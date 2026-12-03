// Um ponto de código Unicode visível. @ é um prefixo literal permitido.
export function isValidPrefix(value: string): boolean {
  return /^[^\s\p{C}\p{M}`<>/\\]$/u.test(value);
}

export const prefixValidationMessage =
  "Use exatamente um caractere visível, como !, ? ou @. Espaços, /, <, >, crase e barra invertida não são permitidos.";
