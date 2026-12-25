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
}: TransactionFormProps) {
  const { t } = useTranslation();

  return (
    <form
      className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-md dark:border-slate-700 dark:bg-slate-800"
      onSubmit={(event) => {
        event.preventDefault();
        void handleAddTransaction(event);
      }}
      onKeyDown={(event) => {
        if (!shouldSaveEditOnEnter(event.nativeEvent)) return;
        event.preventDefault();
        void handleAddTransaction(event);
      }}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="mb-0 flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
          <Plus className="h-4 w-4 text-brand-500" />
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
              transactionType === "investment" ? "toggle-group-btn-active" : ""
            }`}
          >
            {t("transaction.type.investment")}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <TransactionDateField
          value={date}
          onChange={setDate}
          dateFormat={dateFormat}
          firstDayOfWeek={firstDayOfWeek}
          variant="form"
          required
        />
        {account.id === "all" && availableAccounts.length > 0 ? (
          <div>
            <label className="form-label">{t("import.field.account")}</label>
            <CustomSelect
              value={addTargetAccount ? addTargetAccount.id : ""}
              onChange={(val) => {
                const selected = availableAccounts.find((a) =>
                  sameId(a.id, val),
                );
                setAddTargetAccount(selected || null);
              }}
              options={availableAccounts.map((a) => ({
                value: a.id,
                label: a.name,
              }))}
              placeholder={t("account.placeholder.select_account")}
            />
          </div>
        ) : null}
        {transactionType === "investment" ? (
          <div className="sm:col-span-2 xl:col-span-3">
            <InvestmentFields
              variant="form"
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
          </div>
        ) : (
          <>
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
              variant="form"
            />
            <CategoryField
              value={category}
              onChange={setCategory}
              suggestions={categorySuggestions}
              payee={payee}
              availableAccounts={availableAccounts}
              variant="form"
            />
            <NotesField value={notes} onChange={setNotes} variant="form" />
            <div>
              <label className="form-label">{t("import.field.amount")}</label>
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
            </div>
          </>
        )}
      </div>

      <div className="mt-4 flex justify-end">
        <button type="submit" className="btn-primary whitespace-nowrap">
          <Check className="h-4 w-4" />
          {t("account.save_transaction")}
        </button>
      </div>
    </form>
  );
}
