import { en, type MessageKey, type Messages } from "./en";
import { es } from "./es";

export type { MessageKey };
export type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

export function messagesFor(locale: string): Messages {
  return locale.toLowerCase().startsWith("es") ? es : en;
}

export function translator(locale: string): Translate {
  const messages = messagesFor(locale);
  return (key, values = {}) => messages[key].replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match));
}
