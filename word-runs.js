const font = '<w:rFonts w:ascii="Times New Roman" w:eastAsia="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>';

const clean = text => String(text)
  .replace(/\r\n?|\u000B/g, "\n")
  .replace(/[^\u0009\u000A\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "");

const escapeXml = text => text.replace(/[&<>"']/g, char =>
  ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"})[char]);

export function wrun(text, bold, underline, size = 22) {
  const formatting = font + (bold ? "<w:b/><w:bCs/>" : "") +
    (underline ? '<w:u w:val="single"/>' : "") +
    '<w:color w:val="000000"/><w:sz w:val="' + size + '"/><w:szCs w:val="' + size + '"/>';
  const content = clean(text).split(/([\n\t])/).filter(Boolean).map(part => {
    if (part === "\n") return "<w:br/>";
    if (part === "\t") return "<w:tab/>";
    return '<w:t xml:space="preserve">' + escapeXml(part) + '</w:t>';
  }).join("");
  return content ? '<w:r><w:rPr>' + formatting + '</w:rPr>' + content + '</w:r>' : "";
}

export function wrunsOf(node, bold, underline, size = 22) {
  return [...node.childNodes].map((child, index, siblings) => {
    const tag = child.nodeName.toLowerCase();
    // Browsers can represent line breaks inside editable paragraphs with divs.
    const divBoundary = index > 0 && (tag === "div" || siblings[index - 1].nodeName === "DIV");
    const separator = divBoundary ? wrun("\n", bold, underline, size) : "";
    if (child.nodeType === 3) return separator + wrun(child.textContent, bold, underline, size);
    if (child.nodeType !== 1) return "";
    if (tag === "br") return wrun("\n", bold, underline, size);
    if (tag === "div" && child.childNodes.length === 1 && child.firstChild.nodeName === "BR") return separator;
    return separator + wrunsOf(child, bold || tag === "b" || tag === "strong", underline || tag === "u", size);
  }).join("");
}
