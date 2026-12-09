import React, { useState } from 'react';
import { Check, Zap, Sparkles, ShieldCheck, X } from 'lucide-react';

interface Plan {
  id: string;
  name: string;
  cadence: string;
  price: string;
  periodText: string;
  description: string;
  badge?: string;
  highlighted?: boolean;
  features: string[];
  ctaLabel: string;
}

export const PricingSection: React.FC = () => {
  const [selectedPlan, setSelectedPlan] = useState<Plan | null>(null);
  const [activationSuccess, setActivationSuccess] = useState<boolean>(false);
  const [userEmailOrPhone, setUserEmailOrPhone] = useState<string>('');

  const plans: Plan[] = [
    {
      id: 'trial',
      name: '1-Week Free Trial',
      cadence: '7 Days',
      price: '₹0',
      periodText: 'for 7 days · free',
      description: 'Test the full PrintXpress experience with unlimited access and zero commitments.',
      badge: 'Free Trial',
      highlighted: false,
      features: [
        'Unlimited platform access & document uploads',
        'Instant mobile QR token generator',
        'Direct document preview & print trigger',
        'Customer tracking dashboard & live status',
        'No credit card required to start',
      ],
      ctaLabel: 'Start Free Trial',
    },
    {
      id: 'month_1',
      name: '1-Month Plan',
      cadence: '1 Month',
      price: '₹149',
      periodText: 'per 1 month',
      description: 'Ideal for students, faculty, and regular campus document printers.',
      highlighted: false,
      features: [
        'Unlimited website & kiosk uploads for 30 days',
        'Instant QR codes for counter scanning',
        'Live 4-stage print progress timeline',
        'Digital payment receipts & transaction ledger',
        'Mobile, tablet, and PC support',
      ],
      ctaLabel: 'Subscribe for 1 Month',
    },
    {
      id: 'month_6',
      name: '6-Month Plan',
      cadence: '6 Months',
      price: '₹599',
      periodText: 'per 6 months (~₹99/mo)',
      description: 'Popular semester pass with 33% savings and priority counter release.',
      badge: 'Most Popular',
      highlighted: true,
      features: [
        'Unlimited access for full 6 months',
        'Save 33% compared to monthly plan',
        'Fast-track QR scanning at station counters',
        'Complete customer history & order tracking',
        'Multi-device cloud syncing',
        'Priority customer support',
      ],
      ctaLabel: 'Subscribe for 6 Months',
    },
    {
      id: 'year_1',
      name: '1-Year Plan',
      cadence: '1 Year',
      price: '₹999',
      periodText: 'per 1 year (~₹83/mo)',
      description: 'Maximum savings for professionals, academic batches, and frequent users.',
      badge: 'Best Value',
      highlighted: false,
      features: [
        'Unlimited access for full 365 days',
        'Best annual value (under ₹85/month)',
        'Unlimited document uploads & instant QR generation',
        'Full customer tracking & live status progress',
        'Permanent receipt archiving',
        'Priority express station pickup',
      ],
      ctaLabel: 'Subscribe for 1 Year',
    },
  ];

  const handleOpenPlan = (plan: Plan) => {
    setSelectedPlan(plan);
    setActivationSuccess(false);
  };

  const handleActivate = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedPlan?.price !== '₹0') return;
    setActivationSuccess(true);
    setTimeout(() => {
      setSelectedPlan(null);
      setActivationSuccess(false);
      setUserEmailOrPhone('');
    }, 2500);
  };

  return (
    <section id="pricing" className="scroll-mt-20 py-20 bg-slate-50/60 border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-14">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-50 border border-blue-200 rounded-full text-xs font-semibold text-blue-700 mb-3">
            <Zap className="w-3.5 h-3.5" />
            <span>Website Membership Plans</span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-950 font-display">
            Simple, Transparent Website Plans
          </h2>
          <p className="text-sm text-slate-600 mt-2 text-balance">
            Choose the subscription that matches your printing needs. Enjoy unlimited document uploads and instant QR release.
          </p>
        </div>

        {/* 4-Card Responsive Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 items-stretch">
          {plans.map((plan) => (
            <div
              key={plan.id}
              className={`rounded-2xl p-6 flex flex-col justify-between transition-all relative ${
                plan.highlighted
                  ? 'bg-white border-2 border-blue-600 shadow-xl shadow-blue-500/10 ring-2 ring-blue-600/20'
                  : 'bg-white border border-slate-200 shadow-xs hover:border-slate-300 hover:shadow-md'
              }`}
            >
              {plan.badge && (
                <div
                  className={`absolute -top-3 left-1/2 -translate-x-1/2 text-[11px] font-bold uppercase tracking-wider px-3 py-0.5 rounded-full shadow-xs whitespace-nowrap ${
                    plan.highlighted
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-900 text-white'
                  }`}
                >
                  {plan.badge}
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-bold text-slate-900 font-display">
                    {plan.name}
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 min-h-[32px]">
                    {plan.description}
                  </p>
                </div>

                <div className="pt-2 pb-1 border-b border-slate-100">
                  <div className="flex items-baseline gap-1">
                    <span className="text-3xl sm:text-4xl font-extrabold font-mono text-slate-950">
                      {plan.price}
                    </span>
                    <span className="text-xs text-slate-500 font-medium">
                      /{plan.cadence}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400 mt-0.5 block">
                    {plan.periodText}
                  </span>
                </div>

                <ul className="space-y-2.5 text-xs text-slate-600 pt-2">
                  {plan.features.map((feat, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-6 mt-4 border-t border-slate-100">
                <button
                  onClick={() => handleOpenPlan(plan)}
                  className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold transition-all cursor-pointer text-center ${
                    plan.highlighted
                      ? 'bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white shadow-sm'
                      : 'bg-slate-900 hover:bg-slate-800 text-white'
                  }`}
                >
                  {plan.ctaLabel}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Plan Activation Modal */}
      {selectedPlan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs no-print">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 relative animate-in fade-in zoom-in-95 duration-150">
            <button
              onClick={() => setSelectedPlan(null)}
              className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            {activationSuccess ? (
              <div className="text-center py-6 space-y-3">
                <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                  <Check className="w-6 h-6" />
                </div>
                <h3 className="text-lg font-bold text-slate-900 font-display">
                  {selectedPlan.name} Activated!
                </h3>
                <p className="text-xs text-slate-600">
                  Your unlimited website access is now enabled. You can upload files and generate instant QR tokens immediately.
                </p>
              </div>
            ) : selectedPlan.price !== '₹0' ? (
              <div className="space-y-4">
                <div className="space-y-1">
                  <span className="text-[11px] font-bold text-blue-600 uppercase tracking-wider">
                    Website Subscription
                  </span>
                  <h3 className="text-xl font-bold text-slate-900 font-display">
                    {selectedPlan.name} · {selectedPlan.price}
                  </h3>
                  <p className="text-xs text-slate-500">{selectedPlan.description}</p>
                </div>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Online payments are temporarily unavailable. This plan will not be activated
                  until payment processing is restored.
                </div>
              </div>
            ) : (
              <form onSubmit={handleActivate} className="space-y-4">
                <div className="space-y-1">
                  <span className="text-[11px] font-bold text-blue-600 uppercase tracking-wider">
                    Website Subscription
                  </span>
                  <h3 className="text-xl font-bold text-slate-900 font-display">
                    {selectedPlan.name} · {selectedPlan.price}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {selectedPlan.description}
                  </p>
                </div>

                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2 text-xs">
                  <div className="flex justify-between text-slate-600">
                    <span>Plan Duration:</span>
                    <span className="font-semibold text-slate-900">{selectedPlan.cadence}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Platform Access:</span>
                    <span className="font-semibold text-emerald-700">Unlimited Access</span>
                  </div>
                  <div className="flex justify-between text-slate-600 border-t border-slate-200 pt-2 font-bold text-slate-900">
                    <span>Total Payable:</span>
                    <span className="text-sm font-mono">{selectedPlan.price}</span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700 block">
                    Phone Number or Email
                  </label>
                  <input
                    type="text"
                    required
                    value={userEmailOrPhone}
                    onChange={(e) => setUserEmailOrPhone(e.target.value)}
                    placeholder="+91 98765 43210 or name@example.com"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-hidden focus:border-blue-600"
                  />
                  <span className="text-[10px] text-slate-400 block">
                    Used to link your active orders and QR tokens.
                  </span>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    className="w-full py-3 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold text-xs rounded-xl transition-all shadow-md cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      {selectedPlan.price === '₹0'
                        ? 'Activate Free 7-Day Trial'
                        : `Proceed to Pay ${selectedPlan.price} via UPI`}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
