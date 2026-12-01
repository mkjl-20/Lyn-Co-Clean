const technicalErrorPattern = /\b(?:HTTP\s*\d{3}|request to \/api|api key|postgres(?:ql)?|sqlstate|database|supabase|stack trace|ECONN\w+|ETIMEDOUT|ENOTFOUND|fetch failed|internal server error|invalid input syntax|relation .* does not exist|column .* does not exist|duplicate key value|violates .* constraint|unexpected token|cannot read properties|networkerror|JWT)\b/i;

export function isTechnicalErrorMessage(message: string): boolean {
  return technicalErrorPattern.test(message);
}

export function getUserFacingErrorMessage(error: unknown, fallback: string): string {
  const message = typeof error === "string"
    ? error.trim()
    : error instanceof Error
      ? error.message.trim()
      : "";

  return message && !isTechnicalErrorMessage(message) ? message : fallback;
}

export function getUserFacingApiErrorMessage(status: number, message?: string): string {
  const safeMessage = getUserFacingErrorMessage(message, "");
  if (safeMessage) return safeMessage;

  if (status === 0) return "Unable to connect right now. Check your connection and try again.";
  if (status === 401) return "Please sign in again to continue.";
  if (status === 403) return "You don’t have permission to complete this action.";
  if (status === 404) return "We couldn’t find what you’re looking for.";
  if (status === 409) return "That information has changed. Refresh and try again.";
  if (status === 422) return "Please check your information and try again.";
  if (status === 429) return "Too many attempts. Please wait a moment and try again.";
  if (status >= 500) return "Something went wrong on our end. Please try again later.";
  return "We couldn’t complete your request. Please try again.";
}
