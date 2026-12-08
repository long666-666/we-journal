# wejourney 回忆册 · 三页同版式

以原阅读器第 09 页为正文母版。第 08 页是章扉，正文为第 09–11 页。

## 生图提示词

### 开篇第 08–09 页

```text
Use case: precise-object-edit. The sole provided wejourney screenshot is the edit target. Return the same 1536×1024 book-reader screenshot for pages 08–09. Make exactly two small removals inside the spread: erase the left handwritten page-bottom sentence “先到青岛的，是这张明信片。” and erase the right handwritten page-bottom sentence “这趟旅行，最先满一周岁的是攻略。”. Patch those two narrow areas with matching apricot or ivory paper, keeping the same soft grained texture. Preserve both hairline footer rules and page numbers 08 and 09. Everything else, including the entire wejourney application sidebar and toolbar, title “我和阿远的回忆册”, physical gutter, labels, photo/illustration, stamps, dates, body and original handwritten quotes higher up on the pages, remains visually pixel-matched to the reference. Add no new labels or replacement text. These pages are chapter opening and first narrative page, and the single chapter-closing handwritten note is on a future page, so there is no handwritten footer sentence on either of these two pages.
```

### 续页第 10–11 页

```text
Use case: high fidelity ui-mockup, targeted image edit of original wejourney reader. The sole input showing pages 08–09 is an EDIT TARGET and layout master. Show the same software window one page-turn later, pages 10–11. Pixel-match the reference outside the open-book paper: same sidebar foreground, exact lowercase “wejourney”, same active “回忆册”, top title “我和阿远的回忆册”, compact “编辑” and “导出”. The physical book has identical x/y bounds, aspect ratio, gutter, thickness, paper grain, shadows and scale. The bottom page switch reads “上一页  10–11  下一页”. Keep real product UI and full 1536×1024 canvas, never zoom to a naked spread.

Most important editable-template fidelity: both pages 10 and 11 are two instances of the RIGHT-HAND PAGE 09 from the reference. Clone that right-page design master twice onto the unchanged spread. Use the same cream/champagne fine-grained book stock, navy crisp Chinese Song typeface and heading scale, identical generous insets, exact two-column grid with the narrow punched date-tag column on the LEFT of each page and heading/body aligned like the reference. Keep the same thin double blue vertical guide with cross ticks next to the date column, tan punched small backing tags with burnt-red dates, diagonal airmail edging at upper outer corners, subtle blue stamp, and fine rust red footer rule. The porcelain/ivory paper is subtle, like input right page, no heavy speckles, no giant objects. Use same hierarchy and normal line breaks. Each page has two dated editable prose blocks with one small independent physical paper accent between, mirroring reference right-page in-line quote strip footprint, about 74% page width and no more than 100px tall. These objects occupy the same reserved horizontal slot in the page grid. Page 10 objects only: a worn scalloped indigo cream railway booking slip whose only main words “青岛” and small red “待出票”. Page 11 objects only: a cream vintage seafood café receipt whose only printed words “青岛海鲜”, “鱿鱼 × 2”, “炒蛤蜊 × 1”. The heat-printed text is crisp. Fine atmospheric paper fibers, exact sizes. No decorative second sidebar, no quote in a speech bubble. Every right or left page is a flat readable journal with matching alignment.

Exact copy and layout:
Page 10 left title “改不完的攻略”. Under the title retain the small blue link glyph/underline treatment with words “2 段聊天”. The date tabs and prose are:
“2026.04.09”  “阿远把去年的文件发来，名字叫「青岛_最终版」。我打开一看，青旅还是那家，只有日期改成了暑假。”
[booking slip in the quote area]
“2026.07.18”  “本来都在看车次了。偏偏我临时要补课，他周六也走不开。两班车的截图留在聊天里，谁也没点付款。”
At lower left leave open white paper above kindred thin footer rule and folio “10”. No added footer text.

Page 11 right title “校门口也有青岛”. Under the title use the same UI link “2 段聊天”. The date tabs and prose are:
“2026.09.12”  “开学后，阿远拍了张校门口的招牌，上面写着「青岛海鲜」。他说：「先来个近的。」那天我们点了鱿鱼和蛤蜊。”
[small seafood receipt in the same slot]
“2026.11.20”  “第四次去，老板见我们进门就问：「还是老样子？」回宿舍我翻到那份攻略，发现自己一直没舍得删。”
Only here, lower right near the footer and in the same dark blue handwriting as the reference, add exactly one closing sentence “青岛还没去，老板已经认得我们了。” above the footer rule. Folio “11”. No label preceding the sentence. No other AI narration on this or any preceding page, no additional text.
```

### 续页日期校正

```text
Use case: precise-object-edit. Edit the provided image by changing ONLY TWO blue date-range strings directly below the postage stamps near the top of the left and right paper pages, on the same small baseline as “2 段聊天”. On the LEFT page 10 (“改不完的攻略”), replace the existing “2025.03 — 2026.03” with exact “2026.04 — 2026.07”. On the RIGHT page 11 (“校门口也有青岛”), replace the existing “2025.03 — 2026.03” with exact “2026.09 — 2026.11”. Use the exact same typography, alignment, ink, texture and size in those very small regions. All paragraph date tabs are already correct and stay exactly as-is. Preserve absolutely everything else including app chrome, two pages, paper, titles, every body paragraph, ticket, food receipt, bottom footer line, the single handwritten note only on the right page, and 1536×1024 screenshot framing.
```

## 可复用排版规则

- 一份日记保存章扉、正文块、相关聊天引用和一条章末旁白。页码由排版生成。
- 正文母版固定纸底、页边距、日期栏、正文字栏、字号、行距、图文间距、页脚和书脊。09–11 共用一套规则。页码、日期、标题、正文、链接、票面字样都由排版组件绘制。
- 邮戳、纸纹、票据底和插画作为可替换素材。票据用无字底图，票面字从文字字段渲染。素材保存原图，书稿只记录引用和摆放参数。
- 以实际字体、行高和素材尺寸来分页。短段与日期尽量保持在一起，长段按行续排。改字或换图后重排受影响的章节，原话链接继续关联稳定的消息编号。
- 章末旁白只有一个字段，接在正文最后。它与正文一起参与分页，重排后仍落在末页。
