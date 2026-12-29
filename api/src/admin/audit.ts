import type pg from 'pg'
import type { TeamAuth } from './auth.js'
import { ROLE_LABELS } from './rights.js'

export type AuditType = 'login' | 'payment' | 'support' | 'device' | 'team' | 'shop'
export type AuditEntry = { type: AuditType; action: string; summary: string; businessId?: number | null; reason?: string }

/**
 * The one door to the journal. Called with the transaction of the action itself: an action that rolls back leaves no line,
 * and a line that cannot be written rolls the action back. The table refuses any change afterwards (0041).
 */
export async function audit(db: pg.PoolClient | pg.Pool, me: TeamAuth, entry: AuditEntry): Promise<void> {
  await db.query(
    `INSERT INTO team_audit (member_id, member_name, member_role, type, action, summary, business_id, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [me.memberId, me.fullName, ROLE_LABELS[me.role], entry.type, entry.action, entry.summary, entry.businessId ?? null, entry.reason ?? ''],
  )
}

/** "Solèy" and "SOLEY" are the same search, as the database's fold() sees them (0041). */
export const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim()
