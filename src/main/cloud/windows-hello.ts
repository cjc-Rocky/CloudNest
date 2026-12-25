import { execFile } from 'node:child_process';
import path from 'node:path';

const POWERSHELL = path.join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);

const HELLO_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'try {',
  '  Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  '  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name.StartsWith("IAsyncOperation") -and $_.GetParameters()[0].ParameterType.Name -notmatch "WithProgress" } | Select-Object -First 1)',
  '  if (-not $asTaskGeneric) { Write-Output "CLOUDNEST_HELLO_ERROR=AsTask unavailable"; exit 1 }',
  '  function Await-WinRt($operation, $resultType) {',
  '    $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($operation))',
  '    $task.Wait(-1) | Out-Null',
  '    return $task.Result',
  '  }',
  '  [Windows.Security.Credentials.UI.UserConsentVerifier,Windows.Security.Credentials.UI,ContentType=WindowsRuntime] | Out-Null',
  '  $availability = Await-WinRt ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])',
  '  if ($env:CLOUDNEST_HELLO_MODE -eq "verify" -and $availability -eq [Windows.Security.Credentials.UI.UserConsentVerifierAvailability]::Available) {',
  '    $result = Await-WinRt ([Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync($env:CLOUDNEST_HELLO_MESSAGE)) ([Windows.Security.Credentials.UI.UserConsentVerifierVerificationResult])',
  '    Write-Output ("CLOUDNEST_HELLO_RESULT=" + $result)',
  '  }',
  '  Write-Output ("CLOUDNEST_HELLO_AVAILABILITY=" + $availability)',
  '} catch {',
  '  Write-Output ("CLOUDNEST_HELLO_ERROR=" + $_.Exception.Message)',
  '  exit 1',
  '}',
].join('\n');

function runHello(mode: 'availability' | 'verify', message: string, timeout: number): Promise<string> {
  const command = Buffer.from(HELLO_SCRIPT, 'utf16le').toString('base64');
  // -EncodedCommand carries the script; the mode/message travel through the
  // child environment so no user/network text is ever interpolated into code.
  return new Promise((resolve, reject) => {
    execFile(
      POWERSHELL,
      ['-NoProfile', '-NonInteractive', '-Sta', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', command],
      {
        windowsHide: true,
        timeout,
        maxBuffer: 1024 * 1024,
        encoding: 'utf8',
        env: {
          ...process.env,
          CLOUDNEST_HELLO_MODE: mode,
          CLOUDNEST_HELLO_MESSAGE: message,
        },
      },
      (error, stdout) => {
        if (error && !stdout) reject(error);
        else resolve(stdout || '');
      },
    );
  });
}

function availabilityFromOutput(output: string): boolean | null {
  const match = /CLOUDNEST_HELLO_AVAILABILITY=([A-Za-z0-9_]+)/.exec(output);
  if (!match) return null;
  return match[1] === 'Available';
}

/** True only when Windows Hello is configured and enabled for this Windows user. */
export async function checkWindowsHelloAvailability(timeout = 20_000): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    const output = await runHello('availability', '', timeout);
    return availabilityFromOutput(output) === true;
  } catch {
    return false;
  }
}

export type WindowsHelloVerification =
  | { state: 'verified' }
  | { state: 'cancelled' }
  | { state: 'unavailable' }
  | { state: 'failed'; detail: string };

export async function verifyWindowsHello(message: string): Promise<WindowsHelloVerification> {
  if (process.platform !== 'win32') return { state: 'unavailable' };
  try {
    const output = await runHello('verify', message || '云巢：验证身份以重新启用账号', 120_000);
    const availability = availabilityFromOutput(output);
    if (availability !== true) return { state: 'unavailable' };
    const match = /CLOUDNEST_HELLO_RESULT=([A-Za-z0-9_]+)/.exec(output);
    if (!match) return { state: 'failed', detail: 'Windows Hello 没有返回结果' };
    if (match[1] === 'Completed') return { state: 'verified' };
    if (match[1] === 'Canceled') return { state: 'cancelled' };
    if (['DeviceNotPresent', 'NotConfiguredForUser', 'DisabledByPolicy'].includes(match[1])) return { state: 'unavailable' };
    return { state: 'failed', detail: match[1] };
  } catch (error) {
    return { state: 'failed', detail: error instanceof Error ? error.message : String(error) };
  }
}
