// Keep the image in its original job. A link records a confirmed re-application
// of the very same draft under new chapter IDs, without copying any image data.
export function ensureVisualLinks(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS story_visual_links (
      source_job_id TEXT NOT NULL, source_section_id TEXT NOT NULL,
      target_job_id TEXT NOT NULL, target_section_id TEXT NOT NULL,
      PRIMARY KEY (target_job_id, target_section_id),
      FOREIGN KEY (source_job_id, source_section_id) REFERENCES story_visual_chapters(job_id, id) ON DELETE CASCADE,
      FOREIGN KEY (target_job_id, target_section_id) REFERENCES story_visual_chapters(job_id, id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS story_visual_links_source ON story_visual_links(source_job_id);
  `)
}

// Run only for an explicitly identified pair, inside the caller's transaction.
export function linkExistingVisuals(db, sourceId, targetId, contactId, draftSections) {
  ensureVisualLinks(db)
  const job = db.prepare('SELECT * FROM story_visual_jobs WHERE id = ? AND contact_id = ?')
  const source = job.get(sourceId, contactId)
  const target = job.get(targetId, contactId)
  if (source?.status !== 'completed' || target?.status !== 'cancelled' ||
      source.book_title !== target.book_title || source.direction !== target.direction) {
    throw Error('配图任务与书稿不对应。')
  }
  const read = db.prepare(`SELECT id, title, position, status, input, length(image) AS bytes, layout
    FROM story_visual_chapters WHERE job_id = ? ORDER BY position`)
  const originals = read.all(sourceId)
  const targets = read.all(targetId)
  if (!originals.length || originals.length !== targets.length || originals.length !== draftSections.length ||
      new Set(originals.map(c => c.title)).size !== originals.length) throw Error('无法确认唯一的章节顺序。')
  const insert = db.prepare(`INSERT INTO story_visual_links VALUES (?, ?, ?, ?)
    ON CONFLICT(target_job_id, target_section_id) DO NOTHING`)
  for (const [index, from] of originals.entries()) {
    const to = targets[index]
    const draft = draftSections[index]
    const paragraphs = draft.entries.map(e => e.text.trim().slice(0, 900)).filter(Boolean).slice(0, 6)
    if (from.id === to.id || from.position !== to.position || from.status !== 'completed' || !from.bytes || !from.layout ||
        to.status !== 'cancelled' || to.bytes || !to.input || from.title !== to.title || to.title !== draft.title.trim() ||
        JSON.stringify(JSON.parse(to.input).paragraphs) !== JSON.stringify(paragraphs)) {
      throw Error('章节正文、标题或插画状态不一致。')
    }
    insert.run(sourceId, from.id, targetId, to.id)
  }
  const linked = db.prepare(`SELECT count(*) AS n FROM story_visual_links
    WHERE source_job_id = ? AND target_job_id = ?`).get(sourceId, targetId).n
  if (linked !== originals.length) throw Error('关联出现冲突。')
  return linked
}
