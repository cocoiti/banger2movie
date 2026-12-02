import { parse, type DefaultTreeAdapterTypes } from "parse5";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

/**
 * 保存した資料本体（source/deck.html）から、ストップごとのテキストとノートを取り出す
 * （docs/spec/fetch.md の「ストップごとのテキスト」）。ブラウザを使わずに HTML から読む。
 */

export interface DeckStop {
  /** 元のテキスト。`overview` のストップでは空。 */
  text: string;
  /** ストップの中の `bang-notes` のテキスト。なければ空。 */
  notes: string;
  overview: boolean;
}

export interface Deck {
  /** `bang-root` の `languages`。複数の言語を持たない資料では undefined。 */
  languages: string[] | undefined;
  /** `<html lang>`。なければ undefined。 */
  htmlLang: string | undefined;
  /** `bang-root` があるか。 */
  hasRoot: boolean;
  /**
   * ストップごとのテキストを文書の順に返す。
   * @param lang 複数の言語を持つ資料で使う言語。この言語の要素と `lang` のない要素だけを使う
   */
  stops(lang: string | undefined): DeckStop[];
}

/** 区切りで改行にする要素。 */
const BLOCK_ELEMENTS = new Set([
  "address", "article", "aside", "blockquote", "br", "dd", "details", "dialog", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header",
  "hr", "li", "main", "nav", "ol", "p", "pre", "section", "summary", "table", "tr", "ul",
]);

/** テキストとして読まない要素。 */
const SKIPPED_ELEMENTS = new Set(["script", "style", "template", "noscript", "head"]);

/** HTML の空白（全角の空白などは残す）。 */
const HTML_SPACE = /[ \t\n\r\f]+/g;

export function readDeck(html: string): Deck {
  const document = parse(html);
  const htmlElement = findFirst(document, (element) => element.tagName === "html");
  const root = findFirst(document, (element) => element.tagName === "bang-root");
  const languagesAttr = root === undefined ? undefined : attr(root, "languages");
  const languages = languagesAttr?.split(HTML_SPACE).filter((lang) => lang !== "");
  const htmlLang = htmlElement === undefined ? undefined : attr(htmlElement, "lang")?.trim() || undefined;

  const frames = new Map<string, Element>();
  const stops: Element[] = [];
  walk(document, (element, insidePath) => {
    if (element.tagName === "bang-frame") {
      const id = attr(element, "id");
      if (id !== undefined && !frames.has(id)) frames.set(id, element);
    }
    if (element.tagName === "bang-stop" && insidePath) stops.push(element);
  });

  return {
    languages: languages !== undefined && languages.length > 0 ? languages : undefined,
    htmlLang,
    hasRoot: root !== undefined,
    stops(lang) {
      const filter = languages !== undefined && languages.length > 0 ? lang : undefined;
      return stops.map((stop) => {
        const overview = attr(stop, "overview") !== undefined;
        const frameId = attr(stop, "frame");
        const frame = frameId === undefined ? undefined : frames.get(frameId);
        const text = overview || frame === undefined ? "" : textOf([frame], filter);
        const notes = textOf(childElements(stop, "bang-notes", filter), filter);
        return { text, notes, overview };
      });
    },
  };
}

/** 資料本体の題名の候補（docs/spec/fetch.md の「手元の資料の情報」の `title`）。空白は1つにまとめる。 */
export interface DeckTitles {
  /** `<title>` のテキスト。なければ undefined。 */
  documentTitle: string | undefined;
  /** 文書の順で最初の `bang-title` のテキスト。なければ undefined。 */
  bangTitle: string | undefined;
}

export function readDeckTitles(html: string): DeckTitles {
  const document = parse(html);
  const title = findFirst(document, (element) => element.tagName === "title");
  const bangTitle = findFirst(document, (element) => element.tagName === "bang-title");
  const squash = (text: string) => text.replace(/\s+/g, " ").trim();
  return {
    documentTitle:
      title === undefined
        ? undefined
        : squash(title.childNodes.map((node) => (node.nodeName === "#text" ? (node as DefaultTreeAdapterTypes.TextNode).value : "")).join("")),
    bangTitle: bangTitle === undefined ? undefined : squash(textOf([bangTitle], undefined)),
  };
}

/**
 * 要素のテキスト。子の `bang-frame` と `bang-notes` の中は含めない（いちばん外の要素そのものは読む）。
 * 空白は1つにまとめ、ブロック要素の区切りは改行1つにし、前後の空白は除く。
 */
function textOf(elements: Element[], lang: string | undefined): string {
  let raw = "";
  const visit = (node: Node, top: boolean): void => {
    if (node.nodeName === "#text") {
      raw += (node as DefaultTreeAdapterTypes.TextNode).value.replace(HTML_SPACE, " ");
      return;
    }
    if (!isElement(node)) return;
    if (SKIPPED_ELEMENTS.has(node.tagName)) return;
    if (!top && (node.tagName === "bang-frame" || node.tagName === "bang-notes")) return;
    if (!matchesLang(node, lang)) return;
    const block = BLOCK_ELEMENTS.has(node.tagName);
    if (block) raw += "\n";
    for (const child of node.childNodes) visit(child, false);
    if (block) raw += "\n";
  };
  for (const element of elements) {
    visit(element, true);
    raw += "\n";
  }
  return raw
    .split("\n")
    .map((line) => line.replace(/ +/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n");
}

/** ストップの中の `bang-notes`（入れ子の bang-stop の中は除く）。 */
function childElements(stop: Element, tagName: string, lang: string | undefined): Element[] {
  const found: Element[] = [];
  const visit = (node: Node): void => {
    if (!isElement(node)) return;
    if (node !== stop && node.tagName === "bang-stop") return;
    if (!matchesLang(node, lang)) return;
    if (node.tagName === tagName) {
      found.push(node);
      return;
    }
    for (const child of node.childNodes) visit(child);
  };
  visit(stop);
  return found;
}

/** 言語の指定がないか、`lang` のない要素か、`lang` が指定の言語の要素か。 */
function matchesLang(element: Element, lang: string | undefined): boolean {
  if (lang === undefined) return true;
  const value = attr(element, "lang");
  return value === undefined || value.trim().toLowerCase() === lang.toLowerCase();
}

function walk(node: Node, onElement: (element: Element, insidePath: boolean) => void, insidePath = false): void {
  if (isElement(node)) onElement(node, insidePath);
  const inside = insidePath || (isElement(node) && node.tagName === "bang-path");
  if ("childNodes" in node) for (const child of node.childNodes) walk(child, onElement, inside);
}

function findFirst(node: Node, match: (element: Element) => boolean): Element | undefined {
  if (isElement(node) && match(node)) return node;
  if (!("childNodes" in node)) return undefined;
  for (const child of node.childNodes) {
    const found = findFirst(child, match);
    if (found !== undefined) return found;
  }
  return undefined;
}

function isElement(node: Node): node is Element {
  return "tagName" in node;
}

function attr(element: Element, name: string): string | undefined {
  return element.attrs.find((attribute) => attribute.name === name)?.value;
}
