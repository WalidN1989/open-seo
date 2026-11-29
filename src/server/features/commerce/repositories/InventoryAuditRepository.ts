import { runBatch } from "@/db/runBatch";
import { and, desc, eq, notExists } from "drizzle-orm";
import { db } from "@/db";
import {
  commerceInventoryAuditItems,
  commerceInventoryAudits,
  commerceProducts,
  commerceStockMovements,
} from "@/db/schema";
import { BranchRepository } from "./BranchRepository";

async function deleteDraftAudit(organizationId: string, auditId: string) {
  const [deleted] = await db
    .delete(commerceInventoryAudits)
    .where(
      and(
        eq(commerceInventoryAudits.id, auditId),
        eq(commerceInventoryAudits.organizationId, organizationId),
        eq(commerceInventoryAudits.status, "draft"),
        notExists(
          db
            .select({ id: commerceStockMovements.id })
            .from(commerceStockMovements)
            .where(
              and(
                eq(commerceStockMovements.organizationId, organizationId),
                eq(commerceStockMovements.referenceType, "inventory_audit"),
                eq(commerceStockMovements.referenceId, auditId),
              ),
            ),
        ),
      ),
    )
    .returning({ id: commerceInventoryAudits.id });
  return deleted ?? null;
}

async function createAudit(
  organizationId: string,
  input: {
    name: string;
    note?: string | null;
    createdByUserId: string;
    branchId?: string;
  },
) {
  const branch = await BranchRepository.resolve(organizationId, input.branchId);
  const [row] = await db
    .insert(commerceInventoryAudits)
    .values({
      id: crypto.randomUUID(),
      organizationId,
      branchId: branch.id,
      name: input.name,
      note: input.note ?? null,
      createdByUserId: input.createdByUserId,
    })
    .returning();
  return row;
}

async function listAudits(
  organizationId: string,
  limit: number,
  branchId = BranchRepository.defaultId(organizationId),
) {
  return db
    .select()
    .from(commerceInventoryAudits)
    .where(
      and(
        eq(commerceInventoryAudits.organizationId, organizationId),
        eq(commerceInventoryAudits.branchId, branchId),
      ),
    )
    .orderBy(desc(commerceInventoryAudits.createdAt))
    .limit(limit);
}

async function getAudit(organizationId: string, auditId: string) {
  const [row] = await db
    .select()
    .from(commerceInventoryAudits)
    .where(
      and(
        eq(commerceInventoryAudits.id, auditId),
        eq(commerceInventoryAudits.organizationId, organizationId),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function listAuditItems(organizationId: string, auditId: string) {
  return db
    .select({
      item: commerceInventoryAuditItems,
      product: commerceProducts,
    })
    .from(commerceInventoryAuditItems)
    .innerJoin(
      commerceProducts,
      eq(commerceProducts.id, commerceInventoryAuditItems.productId),
    )
    .where(
      and(
        eq(commerceInventoryAuditItems.organizationId, organizationId),
        eq(commerceInventoryAuditItems.auditId, auditId),
      ),
    );
}

async function upsertAuditItem(
  organizationId: string,
  input: {
    auditId: string;
    productId: string;
    expectedQuantity: number;
    countedQuantity: number;
  },
) {
  const [row] = await db
    .insert(commerceInventoryAuditItems)
    .values({ id: crypto.randomUUID(), organizationId, ...input })
    .onConflictDoUpdate({
      target: [
        commerceInventoryAuditItems.auditId,
        commerceInventoryAuditItems.productId,
      ],
      set: {
        expectedQuantity: input.expectedQuantity,
        countedQuantity: input.countedQuantity,
      },
    })
    .returning();
  return row;
}

async function createImportedAudit(
  organizationId: string,
  input: {
    branchId: string;
    name: string;
    note: string;
    createdByUserId: string;
  },
  items: Array<{
    productId: string;
    expectedQuantity: number;
    countedQuantity: number;
  }>,
) {
  const id = crypto.randomUUID();
  await runBatch((tx) => {
    const inserts = [];
    for (let i = 0; i < items.length; i += 10) {
      inserts.push(
        tx.insert(commerceInventoryAuditItems).values(
          items.slice(i, i + 10).map((item) => ({
            id: crypto.randomUUID(),
            organizationId,
            auditId: id,
            ...item,
          })),
        ),
      );
    }
    return [
      tx
        .insert(commerceInventoryAudits)
        .values({ id, organizationId, ...input }),
      ...inserts,
    ];
  });
  return { id };
}

async function setAuditStatus(
  organizationId: string,
  auditId: string,
  status: "draft" | "submitted" | "published" | "reverted",
) {
  const now = new Date().toISOString();
  const [row] = await db
    .update(commerceInventoryAudits)
    .set({
      status,
      updatedAt: now,
      publishedAt: status === "published" ? now : undefined,
      revertedAt: status === "reverted" ? now : undefined,
    })
    .where(
      and(
        eq(commerceInventoryAudits.id, auditId),
        eq(commerceInventoryAudits.organizationId, organizationId),
        status === "submitted"
          ? eq(commerceInventoryAudits.status, "draft")
          : undefined,
      ),
    )
    .returning();
  return row ?? null;
}

export const InventoryAuditRepository = {
  createAudit,
  deleteDraftAudit,
  createImportedAudit,
  listAudits,
  getAudit,
  listAuditItems,
  upsertAuditItem,
  setAuditStatus,
};
