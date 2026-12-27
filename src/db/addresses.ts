export type Address = { id: number; text: string }

export async function listAddresses(db: D1Database): Promise<Address[]> {
  const { results } = await db.prepare('SELECT * FROM addresses ORDER BY id').all<Address>()
  return results
}

export async function addressOf(db: D1Database, id: number): Promise<string> {
  return (await db.prepare('SELECT text FROM addresses WHERE id = ?').bind(id).first<string>('text')) ?? ''
}

export async function addAddress(db: D1Database, text: string): Promise<void> {
  await db.prepare('INSERT INTO addresses (text) VALUES (?)').bind(text).run()
}

export async function renameAddress(db: D1Database, id: number, text: string): Promise<void> {
  await db.prepare('UPDATE addresses SET text = ? WHERE id = ?').bind(text, id).run()
}

/** False, and nothing happens, while a treatment is given there or it is the only one. */
export async function deleteAddress(db: D1Database, id: number): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `DELETE FROM addresses WHERE id = ?1 AND (SELECT count(*) FROM addresses) > 1
       AND NOT EXISTS (SELECT 1 FROM treatments WHERE address_id = ?1 AND removed = 0)`,
    )
    .bind(id)
    .run()
  if (meta.changes) {
    await db.batch([
      db.prepare('DELETE FROM weekly_hours WHERE address_id = ?').bind(id),
      db.prepare('DELETE FROM overrides WHERE address_id = ?').bind(id),
    ])
  }
  return meta.changes > 0
}
