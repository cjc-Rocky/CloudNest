/**
 * Tiny in-app automation hook used only when CLOUDNEST_E2E_PLAN points at a JSON plan.
 * It lets the app be exercised and screenshotted without external debugger attachment,
 * which is useful on locked-down Windows test machines.
 */
import type { BrowserWindow } from 'electron';
import { app } from 'electron';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

interface PlanStep {
  action: 'wait' | 'eval' | 'shot' | 'resize' | 'state' | 'close-window' | 'tray-click' | 'seed-demo-account' | 'quit';
  ms?: number;
  code?: string;
  path?: string;
  width?: number;
  height?: number;
  label?: string;
}

interface E2EPlan {
  steps: PlanStep[];
  resultPath?: string;
}

export interface E2EHooks {
  closeWindow?: () => void;
  clickTray?: () => void;
  getShellState?: () => unknown;
  seedDemoSecondAccount?: () => void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runE2E(win: BrowserWindow, planPath: string, hooks: E2EHooks = {}): Promise<void> {
  const plan = JSON.parse(readFileSync(planPath, 'utf8')) as E2EPlan;
  const resultPath = process.env.CLOUDNEST_E2E_RESULT ?? plan.resultPath ?? path.join(path.dirname(planPath), 'e2e-result.jsonl');
  mkdirSync(path.dirname(resultPath), { recursive: true });
  let sequence = 0;
  const log = (entry: Record<string, unknown>): void => {
    try {
      appendFileSync(resultPath, `${JSON.stringify({ t: Date.now(), seq: sequence++, ...entry })}\n`, 'utf8');
    } catch {
      // Best-effort diagnostics.
    }
  };

  win.webContents.on('console-message', (...args: unknown[]) => {
    const first = args[1] as { level?: unknown; message?: unknown } | number | undefined;
    if (typeof first === 'object' && first) {
      log({ type: 'console', level: first.level, message: first.message });
    } else {
      log({ type: 'console', level: args[1], message: args[2], line: args[3], source: args[4] });
    }
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    log({ type: 'render-process-gone', details });
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    log({ type: 'did-fail-load', errorCode, errorDescription, validatedURL });
  });
  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    log({ type: 'preload-error', preloadPath, error: String(error) });
  });
  win.webContents.on('unresponsive', () => log({ type: 'unresponsive' }));
  win.webContents.on('responsive', () => log({ type: 'responsive' }));
  log({ type: 'hook-attached', url: win.webContents.getURL(), demo: process.env.CLOUDNEST_DEMO === '1' });

  if (win.webContents.isLoading()) {
    await new Promise<void>((resolve) => {
      win.webContents.once('did-finish-load', () => resolve());
      setTimeout(resolve, 15000);
    });
  }
  log({ type: 'loaded' });

  for (const step of plan.steps) {
    try {
      if (step.action === 'wait') {
        await sleep(step.ms ?? 500);
      } else if (step.action === 'eval') {
        const value = await win.webContents.executeJavaScript(step.code ?? 'null', true);
        log({ type: 'eval', label: step.label, value });
      } else if (step.action === 'shot') {
        const image = await win.webContents.capturePage();
        const target = path.resolve(step.path ?? `e2e-${sequence}.png`);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, image.toPNG());
        log({ type: 'shot', path: target, width: image.getSize().width, height: image.getSize().height });
      } else if (step.action === 'resize') {
        win.setSize(step.width ?? 1200, step.height ?? 800);
        await sleep(350);
        log({ type: 'resize', width: step.width, height: step.height });
      } else if (step.action === 'state') {
        log({ type: 'eval', label: step.label, value: hooks.getShellState?.() ?? null });
      } else if (step.action === 'close-window') {
        hooks.closeWindow ? hooks.closeWindow() : win.close();
        await sleep(400);
        log({ type: 'close-window', label: step.label });
      } else if (step.action === 'tray-click') {
        hooks.clickTray?.();
        await sleep(500);
        log({ type: 'tray-click', label: step.label });
      } else if (step.action === 'seed-demo-account') {
        hooks.seedDemoSecondAccount?.();
        await sleep(400);
        log({ type: 'seed-demo-account', label: step.label });
      } else if (step.action === 'quit') {
        break;
      }
    } catch (error) {
      log({
        type: 'step-error',
        action: step.action,
        label: step.label,
        error: error instanceof Error ? error.stack ?? error.message : String(error),
      });
    }
  }
  log({ type: 'done' });
  app.quit();
}
