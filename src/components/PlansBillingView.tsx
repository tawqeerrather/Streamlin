import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CreditCard,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import type {
  BillingCycle,
  PlanTier,
  WorkspacePlanState,
  WorkspacePlanUsage,
} from '../types';
import {
  apiFetchWorkspacePlan,
  apiUpdateWorkspacePlan,
} from '../lib/api';
import {
  PLAN_COMPARISON_ROWS,
  PLAN_DEFINITIONS,
  formatPlanLimit,
} from '../lib/plans';

interface PlansBillingViewProps {
  workspaceName: string;
  isPrimaryOwner: boolean;
  fallbackUsage: WorkspacePlanUsage;
  onPlanChanged?: (plan: PlanTier) => void;
  onToast: (message: string) => void;
}

function getUsagePercent(used: number, limit: number | null): number {
  if (limit === null || limit <= 0) return Math.min(100, used > 0 ? 12 : 0);
  return Math.min(100, Math.round((used / limit) * 100));
}

export function PlansBillingView({
  workspaceName,
  isPrimaryOwner,
  fallbackUsage,
  onPlanChanged,
  onToast,
}: PlansBillingViewProps) {
  const [planState, setPlanState] = useState<WorkspacePlanState | null>(null);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('annual');
  const [loading, setLoading] = useState(true);
  const [savingTier, setSavingTier] = useState<PlanTier | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPlan = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetchWorkspacePlan();
      setPlanState(data);
      setBillingCycle(data.billingCycle);
      onPlanChanged?.(data.plan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workspace plan details.');
    } finally {
      setLoading(false);
    }
  }, [onPlanChanged]);

  useEffect(() => {
    void loadPlan();
  }, [loadPlan]);

  const activeTier: PlanTier = planState?.plan ?? 'free';
  const activeLimits = PLAN_DEFINITIONS[activeTier].limits;
  const usage: WorkspacePlanUsage = planState?.usage ?? fallbackUsage;
  const isPreviewMode = planState?.isPreviewMode ?? true;

  const handleSelectPlan = async (targetPlan: PlanTier) => {
    if (!isPrimaryOwner) {
      setError('Only the primary workspace owner can switch plans.');
      return;
    }
    if (targetPlan === activeTier && billingCycle === (planState?.billingCycle ?? 'monthly')) {
      return;
    }

    setSavingTier(targetPlan);
    setError(null);
    try {
      const updated = await apiUpdateWorkspacePlan({
        plan: targetPlan,
        billingCycle,
      });
      setPlanState(updated);
      onPlanChanged?.(updated.plan);
      onToast(
        targetPlan === 'pro'
          ? `Switched ${workspaceName} to Pro (${billingCycle}).`
          : `Switched ${workspaceName} to the Free plan.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update workspace plan.');
    } finally {
      setSavingTier(null);
    }
  };

  const usageMeters: Array<{
    label: string;
    used: number;
    limit: number | null;
    unit: string;
  }> = [
    {
      label: 'Connected accounts',
      used: usage.connectedAccounts,
      limit: activeLimits.connectedAccounts,
      unit: 'accounts',
    },
    {
      label: 'Posts this month',
      used: usage.postsThisMonth,
      limit: activeLimits.postsPerMonth,
      unit: 'posts',
    },
    {
      label: 'Workspace members',
      used: usage.members,
      limit: activeLimits.workspaceMembers,
      unit: 'members',
    },
    {
      label: 'Webhook endpoints',
      used: usage.webhooks,
      limit: activeLimits.webhooks,
      unit: 'endpoints',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header row with billing cadence switcher */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-[#0F172A] tracking-tight">
            Plans & Billing
          </h2>
          <p className="text-sm text-[#475569] leading-relaxed">
            Compare Free and Pro limits for <span className="font-medium text-[#0F172A]">{workspaceName}</span>.
            <span className="mx-1.5 text-[#94A3B8]" aria-hidden="true">·</span>
            Current tier:{' '}
            <span className="font-semibold text-[#0F172A]">{PLAN_DEFINITIONS[activeTier].name}</span>
          </p>
        </div>

        <div className="inline-flex items-center p-1 bg-[#F1F5F9] rounded-lg self-start sm:self-auto shrink-0">
          <button
            type="button"
            onClick={() => setBillingCycle('monthly')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              billingCycle === 'monthly'
                ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBillingCycle('annual')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              billingCycle === 'annual'
                ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Annual
            <span className="ml-1.5 text-[11px] font-semibold text-[#15803D]">
              Save{' '}
              {Math.round(
                ((PLAN_DEFINITIONS.pro.monthlyPriceUsd -
                  PLAN_DEFINITIONS.pro.annualMonthlyPriceUsd) /
                  PLAN_DEFINITIONS.pro.monthlyPriceUsd) *
                  100,
              )}
              %
            </span>
          </button>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-4 bg-[#FEF2F2] border border-[#FECACA] rounded-xl text-sm text-[#991B1B]"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <p className="leading-relaxed">{error}</p>
        </div>
      )}

      {/* 4-column live usage strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {usageMeters.map((item) => {
          const pct = getUsagePercent(item.used, item.limit);
          const nearLimit = item.limit !== null && item.used >= item.limit;
          return (
            <div
              key={item.label}
              className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-2.5"
            >
              <p className="text-xs font-medium text-[#64748B]">{item.label}</p>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xl font-semibold text-[#0F172A] font-mono tabular-nums">
                  {loading ? '—' : item.used}
                </span>
                <span className="text-xs font-mono tabular-nums text-[#64748B]">
                  of {formatPlanLimit(item.limit)}
                </span>
              </div>
              <div className="h-1.5 bg-[#F1F5F9] rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    nearLimit ? 'bg-[#D97706]' : 'bg-[#2563EB]'
                  }`}
                  style={{ width: `${loading ? 0 : pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </section>

      {/* Free vs Pro Plan Cards */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {(['free', 'pro'] as const).map((tierId) => {
          const plan = PLAN_DEFINITIONS[tierId];
          const isCurrent = activeTier === tierId && !loading;
          const isPro = tierId === 'pro';
          const price =
            billingCycle === 'annual' ? plan.annualMonthlyPriceUsd : plan.monthlyPriceUsd;
          const annualTotal = plan.annualMonthlyPriceUsd * 12;
          const isSaving = savingTier === tierId;
          const canSwitchCycle =
            isCurrent && isPro && planState && planState.billingCycle !== billingCycle;

          return (
            <article
              key={tierId}
              className={`bg-white rounded-xl p-6 flex flex-col justify-between gap-6 border ${
                isPro ? 'border-[#2563EB]' : 'border-[#E2E8F0]'
              }`}
            >
              <div className="space-y-5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lg font-semibold text-[#0F172A]">{plan.name}</h3>
                    <span className="text-xs font-medium text-[#64748B]">
                      {isCurrent
                        ? 'Current plan'
                        : isPro
                          ? 'Recommended for teams'
                          : 'No card required'}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B]">{plan.audience}</p>
                </div>

                <div className="space-y-1">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-3xl font-bold text-[#0F172A] font-mono tabular-nums tracking-tight">
                      ${price}
                    </span>
                    <span className="text-xs text-[#64748B]">/ month</span>
                  </div>
                  <p className="text-xs text-[#64748B] font-mono tabular-nums">
                    {price === 0
                      ? 'Free forever for solo creators'
                      : billingCycle === 'annual'
                        ? `$${annualTotal} billed annually ($${plan.monthlyPriceUsd}/mo billed monthly)`
                        : `Billed monthly · $${annualTotal}/year with annual billing`}
                  </p>
                </div>

                <p className="text-sm text-[#475569] leading-relaxed">{plan.description}</p>

                <ul className="space-y-2.5 pt-4 border-t border-[#F1F5F9]">
                  {plan.highlights.map((feature) => (
                    <li
                      key={feature}
                      className="flex items-start gap-2.5 text-sm text-[#334155] leading-snug"
                    >
                      <Check
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          isPro ? 'text-[#2563EB]' : 'text-[#64748B]'
                        }`}
                      />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  disabled={
                    loading ||
                    savingTier !== null ||
                    !isPrimaryOwner ||
                    (isCurrent && !canSwitchCycle)
                  }
                  onClick={() => void handleSelectPlan(tierId)}
                  className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg transition-colors disabled:opacity-55 disabled:cursor-not-allowed whitespace-nowrap ${
                    isCurrent && !canSwitchCycle
                      ? 'bg-[#F1F5F9] text-[#475569] border border-[#E2E8F0]'
                      : isPro
                        ? 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                        : 'bg-white hover:bg-[#F8FAFC] text-[#0F172A] border border-[#CBD5E1]'
                  }`}
                >
                  {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isSaving
                    ? 'Updating plan…'
                    : isCurrent && !canSwitchCycle
                      ? 'Current plan'
                      : canSwitchCycle
                        ? `Switch to ${billingCycle} billing`
                        : isPro
                          ? 'Upgrade to Pro'
                          : 'Switch to Free'}
                </button>
                {!isPrimaryOwner && (
                  <p className="text-[11px] text-[#64748B] text-center">
                    Only the primary workspace owner can change plans.
                  </p>
                )}
              </div>
            </article>
          );
        })}
      </section>

      {/* Honest billing mode notice */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-4 flex items-start gap-3">
        {isPreviewMode ? (
          <ShieldCheck className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
        ) : (
          <CreditCard className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
        )}
        <p className="text-xs text-[#475569] leading-relaxed">
          {isPreviewMode
            ? 'Plan switching runs in workspace preview mode with no payment collected. Live card billing activates once a Stripe secret key is configured in Settings > Secrets.'
            : 'Billing is managed per workspace with live Stripe subscription status.'}
        </p>
      </section>

      {/* Side-by-side comparison matrix */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0]">
          <h3 className="text-sm font-semibold text-[#0F172A]">Plan comparison</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#64748B]">
                <th className="py-3 px-5 font-semibold">Feature</th>
                <th className="py-3 px-5 font-semibold text-right">Free ($0/mo)</th>
                <th className="py-3 px-5 font-semibold text-right text-[#1D4ED8]">
                  Pro (${billingCycle === 'annual' ? PLAN_DEFINITIONS.pro.annualMonthlyPriceUsd : PLAN_DEFINITIONS.pro.monthlyPriceUsd}/mo)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {PLAN_COMPARISON_ROWS.map((row) => (
                <tr key={row.feature} className="hover:bg-[#F8FAFC]/60 transition-colors">
                  <td className="py-3 px-5 text-[#0F172A] font-medium">{row.feature}</td>
                  <td className="py-3 px-5 text-right text-[#475569] font-mono text-xs tabular-nums whitespace-nowrap">
                    {row.free}
                  </td>
                  <td className="py-3 px-5 text-right text-[#0F172A] font-mono text-xs font-medium tabular-nums whitespace-nowrap">
                    {row.pro}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
