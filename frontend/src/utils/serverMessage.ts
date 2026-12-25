/**
 * What the server said went wrong, when it said it in words.
 *
 * `detail` is a sentence for the app's own refusals and a list of field errors
 * for a request FastAPI could not read; only the sentence is fit to show.
 */
export function serverMessage(error: unknown): string | undefined {
  const detail = (error as { response?: { data?: { detail?: unknown } } } | null)?.response
    ?.data?.detail;
  return typeof detail === "string" && detail ? detail : undefined;
}
