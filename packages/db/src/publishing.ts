import type { D1 } from "./client"
import { newId } from "./writes"

export type Publication = {
  id: string
  title: string
  productId: string | null
  productTitle: string | null
  coverUrl: string | null
  interiorUrl: string | null
  podPackageId: string | null
  pageCount: number | null
  updatedAt: string
}

export type PublicationInput = {
  title: string
  productId: string | null
  coverUrl: string | null
  interiorUrl: string | null
  podPackageId: string | null
  pageCount: number | null
}

const COLUMNS = `pub.id, pub.title, pub.product_id AS productId, p.title AS productTitle,
  pub.cover_url AS coverUrl, pub.interior_url AS interiorUrl, pub.pod_package_id AS podPackageId,
  pub.page_count AS pageCount, pub.updated_at AS updatedAt`

export async function listPublications(db: D1): Promise<Publication[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM publication pub LEFT JOIN product p ON p.id = pub.product_id ORDER BY pub.title`)
    .all<Publication>()
  return results
}

export async function getPublication(db: D1, id: string): Promise<Publication | null> {
  return db
    .prepare(`SELECT ${COLUMNS} FROM publication pub LEFT JOIN product p ON p.id = pub.product_id WHERE pub.id = ?1`)
    .bind(id)
    .first<Publication>()
}

export class PublicationError extends Error {}

/** Creates or updates a publication; a product sells only one publication. */
export async function savePublication(db: D1, id: string | null, input: PublicationInput): Promise<string> {
  const pubId = id || newId("pub")
  if (input.productId) {
    const taken = await db
      .prepare(`SELECT title FROM publication WHERE product_id = ?1 AND id != ?2`)
      .bind(input.productId, pubId)
      .first<{ title: string }>()
    if (taken) throw new PublicationError(`That product is already linked to "${taken.title}".`)
  }
  await db
    .prepare(
      `INSERT INTO publication (id, title, product_id, cover_url, interior_url, pod_package_id, page_count)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT (id) DO UPDATE SET
         title = excluded.title, product_id = excluded.product_id, cover_url = excluded.cover_url,
         interior_url = excluded.interior_url, pod_package_id = excluded.pod_package_id,
         page_count = excluded.page_count, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
    )
    .bind(pubId, input.title, input.productId, input.coverUrl, input.interiorUrl, input.podPackageId, input.pageCount)
    .run()
  return pubId
}

export async function deletePublication(db: D1, id: string): Promise<boolean> {
  const result = await db.prepare(`DELETE FROM publication WHERE id = ?1`).bind(id).run()
  return Boolean(result.meta?.changes)
}

/** Products a publication can be linked to: physical books, newest titles first. */
export async function listLinkableProducts(db: D1): Promise<{ id: string; title: string; publisher: string | null }[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.title, b.publisher FROM product p LEFT JOIN book b ON b.product_id = p.id
        WHERE p.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM variant v WHERE v.product_id = p.id AND v.delivery_type != 'digital')
        ORDER BY p.title`
    )
    .all<{ id: string; title: string; publisher: string | null }>()
  return results
}
