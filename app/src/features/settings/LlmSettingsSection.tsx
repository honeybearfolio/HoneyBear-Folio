import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { HelpCircle, Loader2, Check, AlertCircle } from "lucide-react";
import CustomSelect from "../../components/ui/CustomSelect";
import { rust } from "../../api/tauri-client";
import { useConfirm } from "../../stores/confirm";
import { useToast } from "../../stores/toast";

interface OllamaModel {
  name: string;
  size?: number;
}

export interface LlmSettingsSectionProps {
  showTooltip: (e: React.MouseEvent | React.FocusEvent) => void;
  hideTooltip: (e: React.MouseEvent | React.FocusEvent) => void;
}

export default function LlmSettingsSection({
  showTooltip,
  hideTooltip,
}: LlmSettingsSectionProps) {
  const { t } = useTranslation();
  const [llmUrl, setLlmUrl] = useState("http://localhost:11434/v1");
  const [llmModel, setLlmModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [contextWindow, setContextWindow] = useState("");
  const [detectedContext, setDetectedContext] = useState<number | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const confirm = useConfirm();
  const { showToast } = useToast();

  useEffect(() => {
    void rust.get_llm_settings().then((s) => {
      if (s.url) setLlmUrl(s.url);
      if (s.model) setLlmModel(s.model);
      if (s.api_key) setApiKey(s.api_key);
      if (s.context_window) setContextWindow(String(s.context_window));
      else setContextWindow("");
    });
  }, []);

  async function refreshDetectedContext() {
    try {
      const detected = await rust.detect_llm_context_window();
      setDetectedContext(detected);
    } catch {
      setDetectedContext(null);
    }
  }

  async function saveSettings(model = llmModel, window = contextWindow) {
    const trimmed = window.trim();
    const parsed = Number.parseInt(trimmed, 10);
    const useAuto = trimmed.length === 0;
    await rust.set_llm_settings({
      url: llmUrl,
      model,
      apiKey,
      ...(useAuto
        ? { contextWindowAuto: true }
        : Number.isFinite(parsed) && parsed >= 2048
          ? { contextWindow: parsed }
          : { contextWindowAuto: true }),
    });
    if (useAuto) {
      await refreshDetectedContext();
    }
  }

  async function handleTestConnection() {
    setLoading(true);
    try {
      await saveSettings();
      const ok = await rust.check_llm_connection();
      setConnected(ok);
      if (ok) {
        const list = await rust.list_llm_models();
        setModels(list);
        await refreshDetectedContext();
      }
    } catch {
      setConnected(false);
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveModel(val: string | number) {
    setLlmModel(String(val));
    try {
      await saveSettings(String(val));
    } catch {
      // ignore
    }
  }

  async function handleSaveUrl() {
    try {
      await saveSettings();
    } catch {
      // ignore
    }
  }

  async function handleClearHistory() {
    const ok = await (
      confirm as (
        message: string,
        options?: Record<string, unknown>,
      ) => Promise<boolean>
    )(t("chat.clear_history_confirm"), {
      title: t("chat.clear_history"),
      kind: "warning",
    });
    if (!ok) return;
    try {
      await rust.delete_all_conversations();
      showToast(t("chat.clear_history"), { type: "success" });
    } catch {
      // ignore
    }
  }

  return (
    <>
      <div className="flex items-center justify-between mt-6 mb-2">
        <div className="label-with-help">
          <span
            className="help-wrapper"
            data-tooltip={t("settings.tooltip.llm")}
            role="button"
            tabIndex={0}
            aria-label={t("settings.tooltip.llm")}
            onMouseEnter={showTooltip}
            onFocus={showTooltip}
            onMouseLeave={hideTooltip}
            onBlur={hideTooltip}
          >
            <HelpCircle
              className="w-4 h-4 text-slate-400 help-icon"
              aria-hidden="true"
            />
          </span>
          <label className="settings-label">{t("nav.ai_assistant")}</label>
        </div>
      </div>

      <div className="space-y-3">
        <div>
          <label
            htmlFor="llm-url"
            className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1"
          >
            {t("chat.llm_url")}
          </label>
          <div className="flex gap-2">
            <input
              id="llm-url"
              type="text"
              value={llmUrl}
              placeholder="http://localhost:11434/v1"
              onChange={(e) => {
                setLlmUrl(e.target.value);
              }}
              onBlur={() => {
                void handleSaveUrl();
              }}
              className="flex-1 bg-white dark:bg-slate-700 text-slate-700 dark:text-white text-sm py-1 px-2 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 transition-all outline-none focus:ring-2 focus:ring-brand-500"
            />
            <button
              onClick={() => {
                void handleTestConnection();
              }}
              disabled={loading}
              className="px-3 py-1 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 rounded text-xs hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                t("chat.test_connection")
              )}
            </button>
          </div>
          {connected !== null && (
            <div className="mt-1 flex items-center gap-1.5">
              {connected ? (
                <>
                  <Check className="w-3 h-3 text-emerald-500" />
                  <span className="text-xs text-emerald-600 dark:text-emerald-400">
                    {t("chat.connected")}
                  </span>
                </>
              ) : (
                <>
                  <AlertCircle className="w-3 h-3 text-red-500" />
                  <span className="text-xs text-red-600 dark:text-red-400">
                    {t("chat.not_connected")}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        <div>
          <label
            htmlFor="llm-api-key"
            className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1"
          >
            {t("chat.llm_api_key")}
          </label>
          <input
            id="llm-api-key"
            type="password"
            autoComplete="new-password"
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value);
            }}
            onBlur={() => {
              void handleSaveUrl();
            }}
            placeholder={t("chat.llm_api_key_optional")}
            className="w-full bg-white dark:bg-slate-700 text-slate-700 dark:text-white text-sm py-1 px-2 rounded border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-brand-500"
          />
          <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
            {t("chat.provider_hint")}
          </p>
        </div>

        <div>
          <label
            htmlFor="llm-context-window"
            className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1"
          >
            {t("chat.context_window")}
          </label>
          <input
            id="llm-context-window"
            type="number"
            min={2048}
            step={1024}
            value={contextWindow}
            placeholder={
              detectedContext
                ? t("chat.context_window_auto_placeholder", {
                    count: detectedContext,
                  })
                : t("chat.context_window_auto")
            }
            onChange={(e) => {
              setContextWindow(e.target.value);
            }}
            onBlur={() => {
              void saveSettings();
            }}
            className="w-full bg-white dark:bg-slate-700 text-slate-700 dark:text-white text-sm py-1 px-2 rounded border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-brand-500"
          />
          <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
            {t("chat.context_window_hint")}
            {detectedContext && !contextWindow.trim()
              ? ` ${t("chat.context_window_detected", { count: detectedContext })}`
              : null}
          </p>
        </div>

        {models.length > 0 && (
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              {t("chat.model")}
            </label>
            <div className="relative settings-select">
              <CustomSelect
                value={llmModel}
                onChange={(v) => {
                  void handleSaveModel(v);
                }}
                options={models.map((m) => ({
                  value: m.name,
                  label: m.name,
                }))}
                placeholder={t("chat.setup.select_model")}
                fullWidth={false}
              />
            </div>
          </div>
        )}

        <button
          onClick={() => {
            void handleClearHistory();
          }}
          className="text-xs text-red-600 dark:text-red-400 hover:underline"
        >
          {t("chat.clear_history")}
        </button>
      </div>
    </>
  );
}
