import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { getBusinessModuleAccess } from "@/serverFunctions/business-modules";
import { deleteInventoryAuditDraft } from "@/serverFunctions/commerce";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { INVENTORY_AUDITS_KEY as AUDITS_KEY } from "./inventoryShared";
import { clearSavedStockTake } from "./stockTakeStorage";

export function DeleteInventoryDraftButton({
  auditId,
  auditName,
  branchId,
}: {
  auditId: string;
  auditName: string;
  branchId: string;
}) {
  const queryClient = useQueryClient();
  const access = useQuery({
    queryKey: ["business-modules", "access"],
    queryFn: () => getBusinessModuleAccess(),
    staleTime: 5 * 60_000,
  });
  const mayDeleteDraft =
    access.data?.find((module) => module.key === "crm")?.permission === "admin";
  const deleteDraft = useMutation({
    mutationFn: () => deleteInventoryAuditDraft({ data: { auditId } }),
    onSuccess: async ({ id }) => {
      clearSavedStockTake(branchId, id);
      await queryClient.invalidateQueries({ queryKey: AUDITS_KEY });
      toast.success("Draft deleted");
    },
    onError: (error) => {
      void queryClient.invalidateQueries({ queryKey: AUDITS_KEY });
      toast.error(getStandardErrorMessage(error));
    },
  });

  return mayDeleteDraft ? (
    <button
      type="button"
      className="btn btn-ghost btn-xs gap-1 text-error"
      aria-label={`Delete draft ${auditName}`}
      disabled={deleteDraft.isPending}
      onClick={() => {
        if (
          window.confirm(
            `Permanently delete the draft “${auditName}” and its counts?`,
          )
        ) {
          deleteDraft.mutate();
        }
      }}
    >
      <Trash2 className="size-3.5" /> Delete draft
    </button>
  ) : null;
}
