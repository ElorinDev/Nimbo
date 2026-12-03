export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export const portalArea =
  window.location.pathname.replace(/\/$/u, "") === "/administracao"
    ? "admin"
    : "client";
export const apiBase = `/api/${portalArea}`;

export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok)
    throw new ApiError(
      result.error ?? "Ocorreu um problema. Tente novamente.",
      response.status,
    );
  return result as T;
}

export function errorMessage(error: unknown): string {
  if (error instanceof TypeError)
    return "Confira sua conexão e tente novamente.";
  return error instanceof Error
    ? error.message
    : "Confira sua conexão e tente novamente.";
}
