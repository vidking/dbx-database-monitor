import type { DbxPlugin } from "../../host/dbx";
import type { Translate } from "../../i18n";
import { errorMessage } from "../../monitor/errors";

/** Hands the text to DBX's save dialog and says what happened. */
export async function saveText(plugin: DbxPlugin, t: Translate, fileName: string, contentType: string, text: string): Promise<string> {
  if (!plugin.saveFile) return t("exportUnavailable");
  try {
    const bytes = new TextEncoder().encode(text);
    const result = await plugin.saveFile({ fileName, contentType }, bytes.slice().buffer);
    return result ? t("exported") : "";
  } catch (error) {
    return errorMessage(error);
  }
}
