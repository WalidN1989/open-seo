import { and, eq, sql, type SQL } from "drizzle-orm";
import type { runBatch } from "@/db/runBatch";
import { commerceInventoryBalances, commerceStockMovements } from "@/db/schema";
import { BranchRepository } from "./BranchRepository";

export type StockMovementDraft = {
  branchId?: string;
  productId: string;
  movementType: "receipt" | "sale" | "return" | "adjustment" | "audit";
  quantityDelta: number;
  reason?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  actorUserId?: string | null;
};

/** Shared writes let an order's state transition guard its stock in one batch. */
export function inventoryMovementStatements(
  tx: Parameters<Parameters<typeof runBatch>[0]>[0],
  organizationId: string,
  movements: StockMovementDraft[],
  eligible?: SQL,
) {
  const now = new Date().toISOString();
  return [
    ...movements.map((movement) => {
      const values = {
        id: crypto.randomUUID(),
        organizationId,
        branchId:
          movement.branchId ?? BranchRepository.defaultId(organizationId),
        productId: movement.productId,
        movementType: movement.movementType,
        quantityDelta: movement.quantityDelta,
        reason: movement.reason ?? null,
        referenceType: movement.referenceType ?? null,
        referenceId: movement.referenceId ?? null,
        actorUserId: movement.actorUserId ?? null,
      };
      return eligible
        ? tx.insert(commerceStockMovements).select(
            tx
              .select({
                id: sql<string>`${values.id}`.as("id"),
                branchId: sql<string>`${values.branchId}`.as("branchId"),
                organizationId: sql<string>`${organizationId}`.as(
                  "organizationId",
                ),
                productId: sql<string>`${values.productId}`.as("productId"),
                movementType: sql<string>`${values.movementType}`.as(
                  "movementType",
                ),
                quantityDelta: sql<number>`${values.quantityDelta}`.as(
                  "quantityDelta",
                ),
                reason: sql<string | null>`${values.reason}`.as("reason"),
                referenceType: sql<string | null>`${values.referenceType}`.as(
                  "referenceType",
                ),
                referenceId: sql<string | null>`${values.referenceId}`.as(
                  "referenceId",
                ),
                actorUserId: sql<string | null>`${values.actorUserId}`.as(
                  "actorUserId",
                ),
                createdAt: sql<string>`${now}`.as("createdAt"),
              })
              .from(sql`(select 1) as eligible_movement`)
              .where(eligible),
          )
        : tx.insert(commerceStockMovements).values(values);
    }),
    ...movements.flatMap((movement) => {
      const branchId =
        movement.branchId ?? BranchRepository.defaultId(organizationId);
      const id = crypto.randomUUID();
      return [
        eligible
          ? tx
              .insert(commerceInventoryBalances)
              .select(
                tx
                  .select({
                    id: sql<string>`${id}`.as("id"),
                    branchId: sql<string>`${branchId}`.as("branchId"),
                    organizationId: sql<string>`${organizationId}`.as(
                      "organizationId",
                    ),
                    productId: sql<string>`${movement.productId}`.as(
                      "productId",
                    ),
                    quantityOnHand: sql<number>`0`.as("quantityOnHand"),
                    updatedAt: sql<string>`${now}`.as("updatedAt"),
                  })
                  .from(sql`(select 1) as eligible_balance`)
                  .where(eligible),
              )
              .onConflictDoNothing()
          : tx
              .insert(commerceInventoryBalances)
              .values({
                id,
                organizationId,
                branchId,
                productId: movement.productId,
                quantityOnHand: 0,
                updatedAt: now,
              })
              .onConflictDoNothing(),
        tx
          .update(commerceInventoryBalances)
          .set({
            quantityOnHand: sql`case when ${commerceInventoryBalances.quantityOnHand} + ${movement.quantityDelta} < 0 then null else ${commerceInventoryBalances.quantityOnHand} + ${movement.quantityDelta} end`,
            updatedAt: now,
          })
          .where(
            and(
              eq(commerceInventoryBalances.organizationId, organizationId),
              eq(commerceInventoryBalances.branchId, branchId),
              eq(commerceInventoryBalances.productId, movement.productId),
              eligible,
            ),
          ),
      ];
    }),
  ];
}
