import { Plus, Check } from "lucide-react";
import CustomSelect from "../../components/ui/CustomSelect";
import { useTranslation } from "react-i18next";
import { sameId } from "../../utils/ids";
import type {
  AccountDetailsAccount,
  AvailableAccount,
  AutocompleteSuggestion,
  TickerSuggestion,
} from "./account-details-types";
import {
  TransactionDateField,
  PayeeField,
  CategoryField,
  NotesField,
  TransactionAmountFields,
  InvestmentFields,
  shouldSaveEditOnEnter,
} from "./transaction-fields";

interface TransactionFormProps {
  account: AccountDetailsAccount;
  availableAccounts: AvailableAccount[];
  addTargetAccount: AvailableAccount | null;
  setAddTargetAccount: (v: AvailableAccount | null) => void;
  transactionType: string;
  setTransactionType: (v: string) => void;
  date: string;
  setDate: (v: string) => void;
  payee: string;
  setPayee: (v: string) => void;
  category: string;
  setCategory: (v: string) => void;
  notes: string;
  setNotes: (v: string) => void;
  amount: string;
  setAmount: (v: string) => void;
  ticker: string;
  setTicker: (v: string) => void;
  shares: string;
  setShares: (v: string) => void;
  pricePerShare: string;
  setPricePerShare: (v: string) => void;
  fee: string;
  setFee: (v: string) => void;
  isBuy: boolean;
  setIsBuy: (v: boolean) => void;
  selectedCurrency: string;
  setSelectedCurrency: (v: string) => void;
  tickerSuggestions: TickerSuggestion[];
  showTickerSuggestions: boolean;
  setShowTickerSuggestions: (v: boolean) => void;
  handleTickerChange: (query: string) => void;
  handleSharesChange: (num: number) => void;
  handlePricePerShareChange: (num: number) => void;
  payeeSuggestions: AutocompleteSuggestion[];
  categorySuggestions: AutocompleteSuggestion[];
  handleAddTransaction: (e: React.SyntheticEvent) => Promise<void>;
  dateFormat: string;
  firstDayOfWeek: number;
  appCurrency: string;
  checkAndPrompt: (currency: string) => Promise<boolean>;
  showInvestmentColumns?: boolean;
}

export default function TransactionForm({
  account,
  availableAccounts,
  addTargetAccount,
  setAddTargetAccount,
  transactionType,
  setTransactionType,
  date,
  setDate,
  payee,
  setPayee,
  category,
  setCategory,
  notes,
  setNotes,
  amount,
  setAmount,
  ticker,
  setTicker,
  shares,
  pricePerShare,
  fee,
  setFee,
  isBuy,
  setIsBuy,
  selectedCurrency,
  setSelectedCurrency,
  tickerSuggestions,
  showTickerSuggestions,
  setShowTickerSuggestions,
  handleTickerChange,
  handleSharesChange,
  handlePricePerShareChange,
  payeeSuggestions,
  categorySuggestions,
  handleAddTransaction,
  dateFormat,
  firstDayOfWeek,
  appCurrency,
  checkAndPrompt,
  showInvestmentColumns = false,
}: TransactionFormProps) {
  const { t } = useTranslation();

  const columnCount =
    6 +
    (account.id === "all" ? 1 : 0) +
    (showInvestmentColumns || transactionType === "investment" ? 4 : 0);

  const accountSelect =
    account.id === "all" && availableAccounts.length > 0 ? (
      <td className="px-2 py-1.5">
        <CustomSelect
          value={addTargetAccount ? addTargetAccount.id : ""}
          onChange={(val) => {
            const selected = availableAccounts.find((a) => sameId(a.id, val));
            setAddTargetAccount(selected || null);
          }}
          options={availableAccounts.map((a) => ({
            value: a.id,
            label: a.name,
          }))}
          placeholder={t("account.placeholder.select_account")}
        />
      </td>
    ) : null;

  return (
    <>
      <tr className="bg-slate-50 dark:bg-slate-900/40">
        <td colSpan={columnCount} className="!py-1.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold mb-0 text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <Plus className="w-4 h-4 text-brand-500" />
              {t("account.new_transaction")}
            </h3>
            <div className="toggle-group">
              <button
                type="button"
                onClick={() => {
                  setTransactionType("cash");
                }}
                className={`toggle-group-btn ${
                  transactionType === "cash" ? "toggle-group-btn-active" : ""
                }`}
              >
                {t("dashboard.assets.cash")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTransactionType("investment");
                }}
                className={`toggle-group-btn flex items-center gap-1.5 ${
                  transactionType === "investment"
                    ? "toggle-group-btn-active"
                    : ""
                }`}
              >
                {t("transaction.type.investment")}
              </button>
            </div>
          </div>
        </td>
      </tr>
      <tr
        className="bg-white dark:bg-slate-800"
        onKeyDown={(event) => {
          if (!shouldSaveEditOnEnter(event.nativeEvent)) return;
          event.preventDefault();
          void handleAddTransaction(event);
        }}
      >
        <td className="px-2 py-1.5">
          <TransactionDateField
            value={date}
            onChange={setDate}
            dateFormat={dateFormat}
            firstDayOfWeek={firstDayOfWeek}
            variant="inline"
            required
          />
        </td>
        {accountSelect}
        {transactionType === "investment" ? (
          <InvestmentFields
            variant="cells"
            date={date}
            onDateChange={setDate}
            dateFormat={dateFormat}
            firstDayOfWeek={firstDayOfWeek}
            includeDate={false}
            isBuy={isBuy}
            onBuySellChange={setIsBuy}
            ticker={ticker}
            onTickerChange={setTicker}
            onTickerQueryChange={handleTickerChange}
            shares={shares}
            onSharesChange={handleSharesChange}
            pricePerShare={pricePerShare}
            onPricePerShareChange={handlePricePerShareChange}
            fee={fee}
            onFeeChange={(num) => {
              setFee(String(num));
            }}
            currency={selectedCurrency}
            onCurrencyChange={setSelectedCurrency}
            onCurrencySelected={(currency) => {
              void checkAndPrompt(currency);
            }}
            tickerSuggestions={tickerSuggestions}
            showTickerSuggestions={showTickerSuggestions}
            onShowTickerSuggestionsChange={setShowTickerSuggestions}
            onTickerSuggestionSelect={(suggestion) => {
              setTicker(suggestion.symbol);
              if (suggestion.currency) {
                setSelectedCurrency(
                  suggestion.currency || appCurrency || "USD",
                );
              }
            }}
          />
        ) : (
          <>
            <td className="px-2 py-1.5">
              <PayeeField
                value={payee}
                onChange={(nextPayee, isTransfer) => {
                  setPayee(nextPayee);
                  if (isTransfer) {
                    setCategory("Transfer");
                  }
                }}
                suggestions={payeeSuggestions}
                availableAccounts={availableAccounts}
                variant="inline"
              />
            </td>
            <td className="px-2 py-1.5">
              <CategoryField
                value={category}
                onChange={setCategory}
                suggestions={categorySuggestions}
                payee={payee}
                availableAccounts={availableAccounts}
                variant="inline"
              />
            </td>
            <td className="px-2 py-1.5">
              <NotesField value={notes} onChange={setNotes} variant="inline" />
            </td>
            {showInvestmentColumns && (
              <>
                <td className="px-2 py-1.5 text-center text-slate-400">—</td>
                <td className="px-2 py-1.5 text-center text-slate-400">—</td>
                <td className="px-2 py-1.5 text-center text-slate-400">—</td>
                <td className="px-2 py-1.5 text-center text-slate-400">—</td>
              </>
            )}
            <td className="px-2 py-1.5">
              <TransactionAmountFields
                amount={amount}
                onAmountChange={(value) => {
                  setAmount(String(value));
                }}
                currency={selectedCurrency}
                onCurrencyChange={setSelectedCurrency}
                onCurrencySelected={(currency) => {
                  void checkAndPrompt(currency);
                }}
              />
            </td>
          </>
        )}
        <td className="px-2 py-1.5 text-center">
          <button
            type="button"
            className="btn-primary whitespace-nowrap"
            onClick={(event) => {
              void handleAddTransaction(event);
            }}
          >
            <Check className="w-4 h-4" />
            {t("account.save_transaction")}
          </button>
        </td>
      </tr>
    </>
  );
}
