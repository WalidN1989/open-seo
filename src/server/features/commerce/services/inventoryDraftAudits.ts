import { BusinessModuleService } from "@/server/features/business-modules/services/BusinessModuleService";
import { AppError } from "@/server/lib/errors";
import { InventoryRepository } from "../repositories/InventoryRepository";

export async function deleteDraftAudit(
  organizationId: string,
  userId: string,
  auditId: string,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "crm",
    "admin",
  );
  await requireDraftAudit(organizationId, auditId);
  const deleted = await InventoryRepository.deleteDraftAudit(
    organizationId,
    auditId,
  );
  if (!deleted) {
    throw new AppError("CONFLICT", "This draft can no longer be deleted.");
  }
  return deleted;
}

export async function requireDraftAudit(
  organizationId: string,
  auditId: string,
) {
  const audit = await InventoryRepository.getAudit(organizationId, auditId);
  if (!audit) throw new AppError("NOT_FOUND");
  if (audit.status !== "draft") {
    throw new AppError(
      "VALIDATION_ERROR",
      "This audit has already been published.",
    );
  }
  return audit;
}
