/** Rows of the mysql client's --xml output. */
const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const decode = (text: string) =>
  text.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (match, name: string) =>
    name.startsWith("#") ? String.fromCodePoint(Number(name[1] === "x" ? `0${name.slice(1)}` : name.slice(1))) : (ENTITIES[name] ?? match),
  );

export function parseXml(xml: string): Record<string, unknown>[] {
  return [...xml.matchAll(/<row>([\s\S]*?)<\/row>/g)].map(([, row]) =>
    Object.fromEntries(
      [...row!.matchAll(/<field name="([^"]*)"(?:\s+xsi:nil="true"\s*\/>|\s*\/>|>([\s\S]*?)<\/field>)/g)].map(([whole, name, value]) => [
        decode(name!),
        whole.includes('xsi:nil="true"') ? null : decode(value ?? ""),
      ]),
    ),
  );
}

