export type Block = { id: number; start_ms: number; end_ms: number; note: string }

export async function blocksBetween(db: D1Database, fromMs: number, toMs: number): Promise<Block[]> {
  const { results } = await db
    .prepare('SELECT * FROM blocks WHERE start_ms < ?2 AND end_ms > ?1 ORDER BY start_ms')
    .bind(fromMs, toMs)
    .all<Block>()
  return results
}

export function getBlock(db: D1Database, id: number): Promise<Block | null> {
  return db.prepare('SELECT * FROM blocks WHERE id = ?').bind(id).first<Block>()
}
