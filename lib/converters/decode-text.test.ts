// @vitest-environment node
import { describe, expect, test } from "vitest";
import { decodeText } from "@/lib/converters/decode-text";

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
const ascii = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0));
/** Encodes by searching the decoder's own table, since browsers only encode UTF-8. */
function encode(text: string, encoding: string) {
  const table = new Map<string, number[]>();
  const decoder = new TextDecoder(encoding);
  for (let lead = 0x80; lead <= 0xff; lead += 1) {
    const single = decoder.decode(Uint8Array.of(lead));
    if ([...single].length === 1 && single !== "\ufffd") table.set(single, [lead]);
    for (let trail = 0x40; trail <= 0xfe; trail += 1) {
      const pair = decoder.decode(Uint8Array.of(lead, trail));
      if ([...pair].length === 1 && pair !== "\ufffd" && !table.has(pair)) table.set(pair, [lead, trail]);
    }
  }
  return Uint8Array.from([...text].flatMap((character) => (character < "\x80" ? [character.charCodeAt(0)] : table.get(character)!)));
}

describe("decodeText", () => {
  test("reads UTF-8 without a warning and drops its byte-order mark", () => {
    expect(decodeText(new TextEncoder().encode("\ufeffcafé 日本"))).toEqual({ text: "café 日本", encoding: "utf-8" });
    expect(decodeText(new Uint8Array())).toEqual({ text: "", encoding: "utf-8" });
  });

  test("reads UTF-16 with and without a byte-order mark", () => {
    expect(decodeText(bytes("fffe4100e900")).text).toBe("Aé");
    expect(decodeText(bytes("feff004100e9")).text).toBe("Aé");
    expect(decodeText(bytes("4e0061006d006500")).text).toBe("Name");
  });

  test.each([
    ["shift_jis", "名前,年齢,住所\n佐藤太郎,30,東京\n三木英子,25,大阪\n髙橋淳,35,名古屋"],
    ["shift_jis", "これは日本語のテキストです。"],
    ["euc-jp", "これは日本語のテキストです。名前と住所"],
    ["gb18030", "姓名,年龄,城市\n张伟,30,北京\n王芳,25,上海\n中文测试数据"],
    ["big5", "姓名,年齡,城市\n陳大文,30,台北\n這是繁體中文的測試資料"],
    ["euc-kr", "이름,나이,도시\n김철수,30,서울\n한국어 시험 자료입니다"],
    ["windows-1251", "Имя,Город\nИван Петров,Москва\nПривет, мир"],
    ["windows-1252", "Name,Städte\nJosé Muñoz,Köln\nFrançois,Orléans — “it’s” 5€"],
    ["windows-1252", "It’s,don’t\nwe’ve,they’ll"],
    ["windows-1252", "informação,ações,não\nlições,coração"],
  ])("recognizes %s: %s", (encoding, text) => {
    const result = decodeText(encode(text, encoding));
    expect(result).toMatchObject({ encoding, text });
    expect(result.warning).toContain("not UTF-8");
  });

  test("trusts an encoding the file declares", () => {
    const html = decodeText(new Uint8Array([...ascii('<meta charset="iso-8859-2"><p>'), 0xb3]), "html");
    expect(html).toEqual({ text: '<meta charset="iso-8859-2"><p>ł', encoding: "iso-8859-2" });
    const xml = decodeText(new Uint8Array([...ascii('<?xml version="1.0" encoding="windows-1250"?><a>'), 0xb3]), "xml");
    expect(xml.text).toContain("ł");
  });
});
