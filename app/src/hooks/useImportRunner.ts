import { useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "../stores/toast";
import { handleAsyncError, logError } from "../utils/errors";
import { useNumberFormat } from "../stores/number-format";
import { parseNumberWithLocale } from "../utils/format";
import { parseFileForImport } from "../utils/import-parser";
import { importTransactionsFromRows } from "../utils/import-transactions";
import type {
  FieldMapping,
  ImportError,
  ImportProgress,
} from "../components/shared/import-types";

interface UseImportRunnerOptions {
  onImportComplete: () => void;
  onClose: () => void;
}

export function useImportRunner({
  onImportComplete,
  onClose,
}: UseImportRunnerOptions) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const { locale } = useNumberFormat();
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<ImportProgress>({
    current: 0,
    total: 0,
    success: 0,
    failed: 0,
  });
  const [importErrors, setImportErrors] = useState<ImportError[]>([]);
  const [showImportSummary, setShowImportSummary] = useState(false);

  const parseNumber = useCallback(
    (value: unknown) => parseNumberWithLocale(value, locale),
    [locale],
  );

  const runImport = useCallback(
    async (file: File, mapping: FieldMapping) => {
      if (!mapping.account && !file.name.toLowerCase().endsWith(".json")) {
        alert(t("error.no_account_mapping"));
        return;
      }

      setImporting(true);
      setShowImportSummary(false);
      setImportErrors([]);

      try {
        const { rows, assets, liabilities, accounts } =
          await parseFileForImport(file);
        const result = await importTransactionsFromRows(
          rows,
          mapping,
          assets,
          liabilities,
          accounts,
          {
            parseNumber,
            t,
            onProgress: setProgress,
          },
        );

        setImportErrors(result.importErrors);

        const { successCount, failCount } = result;
        const {
          accountImportSummary,
          assetImportSummary,
          liabilityImportSummary,
        } = result;

        const accountMsg =
          accountImportSummary.imported > 0
            ? `${String(accountImportSummary.imported)} accounts, `
            : "";
        const assetMsg =
          assetImportSummary.imported > 0
            ? `, ${String(assetImportSummary.imported)} assets imported`
            : "";
        const liabilityMsg =
          liabilityImportSummary.imported > 0
            ? `, ${String(liabilityImportSummary.imported)} liabilities imported`
            : "";
        const hasErrors =
          failCount > 0 ||
          assetImportSummary.errors.length > 0 ||
          liabilityImportSummary.errors.length > 0 ||
          accountImportSummary.errors.length > 0;

        if (hasErrors) {
          showToast(
            `Import completed: ${accountMsg}${String(successCount)} transactions succeeded, ${String(failCount)} failed${assetMsg}${liabilityMsg}`,
            { type: "error" },
          );
          logError("Import completed with row errors", {
            importErrors: result.importErrors,
            assetErrors: assetImportSummary.errors,
            liabilityErrors: liabilityImportSummary.errors,
            accountErrors: accountImportSummary.errors,
          });
        } else {
          showToast(
            `${accountMsg}${String(successCount)} transactions imported${assetMsg}${liabilityMsg}`,
            { type: "success" },
          );
        }

        onImportComplete();
        if (failCount === 0) {
          setTimeout(() => {
            onClose();
          }, 1500);
        } else {
          setShowImportSummary(true);
        }
      } catch (err) {
        handleAsyncError({
          context: "Import failed",
          error: err,
          userMessage: t("import.failed"),
          toast: (message) => {
            showToast(message, { type: "error" });
          },
        });
      } finally {
        setImporting(false);
      }
    },
    [parseNumber, t, showToast, onImportComplete, onClose],
  );

  return {
    importing,
    progress,
    importErrors,
    showImportSummary,
    runImport,
  };
}
