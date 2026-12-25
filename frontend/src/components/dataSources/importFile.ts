/** What the file picker offers. */
export const IMPORT_FILE_TYPES = ".csv,.xlsx";

/** The server's cap (`MAX_FILE_BYTES`), checked here before the upload. */
const MAX_BYTES = 5 * 1024 * 1024;

/** The translation key of what is wrong with a file, or null when it can be sent. */
export function importFileProblem(file: File): string | null {
  if (!/\.(csv|xlsx)$/i.test(file.name)) return "dataSources.import.unsupportedType";
  if (file.size > MAX_BYTES) return "dataSources.import.fileTooLarge";
  return null;
}
