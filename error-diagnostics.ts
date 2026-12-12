import {
  getPasswordCryptoOperationStage,
  type PasswordCryptoOperationStage,
} from './password-security.ts';

export interface SanitizedErrorDiagnostics {
  name: string;
  message: string;
  stackFrames: string[];
  operationStage?: PasswordCryptoOperationStage;
}

const SAFE_GENERIC_MESSAGES = new Set([
  'not supported',
  'not implemented',
  'operation not supported',
  'the operation is not supported',
  'this operation is not supported',
  'method not supported',
  'the method is not supported',
]);

export function sanitizeErrorDiagnostics(error: unknown): SanitizedErrorDiagnostics {
  if (!(error instanceof Error)) {
    return {
      name: 'UnknownError',
      message: '[redacted]',
      stackFrames: [],
    };
  }

  const name = /^[A-Z][A-Za-z0-9]{0,38}Error$/.test(error.name)
    ? error.name
    : 'Error';
  const normalizedMessage = error.message.trim().replace(/\s+/g, ' ').toLowerCase();
  const message = SAFE_GENERIC_MESSAGES.has(normalizedMessage)
    ? normalizedMessage
    : '[redacted]';
  const operationStage = getPasswordCryptoOperationStage(error);

  return {
    name,
    message,
    stackFrames: sanitizeStackFrames(error.stack),
    ...(operationStage ? { operationStage } : {}),
  };
}

function sanitizeStackFrames(stack: string | undefined): string[] {
  if (!stack) return [];

  return stack
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const match = /^\s*at\s+(?:(.*?)\s+\()?(.+):(\d+):\d+\)?$/.exec(line);
      if (!match) return null;

      const rawFunctionName = (match[1] || '<anonymous>')
        .replace(/^async\s+/, '')
        .trim();
      const functionName = /^[A-Za-z0-9_.$<>-]{1,80}$/.test(rawFunctionName)
        ? rawFunctionName
        : '<anonymous>';
      const sourcePath = (match[2] || '').replace(/[?#].*$/, '').replace(/\\/g, '/');
      const rawFileName = sourcePath.slice(sourcePath.lastIndexOf('/') + 1);
      const fileName =
        /^[A-Za-z0-9_.-]{1,120}\.(?:[cm]?js|tsx?)$/.test(rawFileName)
          ? rawFileName
          : '<redacted-file>';

      return `${functionName} (${fileName}:${match[3]})`;
    })
    .filter((frame): frame is string => frame !== null)
    .slice(0, 16);
}
