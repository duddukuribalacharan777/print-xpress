import React, { useState, useEffect } from 'react';
import { usePrint } from '../context/PrintContext';
import {
  ShieldCheck,
  Store,
  IndianRupee,
  Check,
  Search,
  Trash2,
  RefreshCw,
  ArrowLeft,
  Sparkles,
  Mail,
  MapPin,
  Lock,
  LogOut,
  ArrowRight,
  Globe,
  KeyRound,
} from 'lucide-react';

type AdminSubFilter =
  | 'ALL'
  | 'TRIAL_ACTIVE'
  | 'EXPIRED'
  | 'MONTHLY_ACTIVE'
  | 'YEARLY_ACTIVE';

export const WebsiteAdminDashboard: React.FC = () => {
  const {
    isWebsiteAdminAuthenticated,
    websiteAdminEmail,
    loginWebsiteAdmin,
    changeWebsiteAdminPassword,
    logoutWebsiteAdmin,
    platformUpiId,
    registeredShops,
    platformTransactions,
    serverCurrentTime,
    testClockOffsetMs,
    updatePlatformUpiId,
    deleteRegisteredShop,
    refreshPlatformOverview,
    triggerBackendTestClock,
    setCurrentView,
  } = usePrint();

  // Website Admin Login State (Only Login — No Registration)
  const [adminLoginEmail, setAdminLoginEmail] = useState(
    websiteAdminEmail || 'duddukuribalacharan777@gmail.com'
  );
  const [adminLoginPassword, setAdminLoginPassword] = useState('');
  const [adminLoginError, setAdminLoginError] = useState('');
  const [isSigningIn, setIsSigningIn] = useState(false);

  // Change Password State (usable both from Login screen toggle & inside Dashboard)
  const [showLoginPasswordChange, setShowLoginPasswordChange] = useState(false);
  const [currentAdminPass, setCurrentAdminPass] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState(
    websiteAdminEmail || 'duddukuribalacharan777@gmail.com'
  );
  const [newAdminPass, setNewAdminPass] = useState('');
  const [passChangeError, setPassChangeError] = useState('');
  const [passChangeSuccess, setPassChangeSuccess] = useState(false);
  const [isUpdatingPass, setIsUpdatingPass] = useState(false);

  // Dashboard State
  const [upiInput, setUpiInput] = useState(platformUpiId);
  const [savedUpiNotice, setSavedUpiNotice] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<AdminSubFilter>('ALL');
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    setUpiInput(platformUpiId);
  }, [platformUpiId]);

  useEffect(() => {
    if (websiteAdminEmail) {
      setAdminLoginEmail(websiteAdminEmail);
      setNewAdminEmail(websiteAdminEmail);
    }
  }, [websiteAdminEmail]);

  const handleWebsiteAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminLoginError('');
    setIsSigningIn(true);
    const result = await loginWebsiteAdmin(adminLoginEmail, adminLoginPassword);
    setIsSigningIn(false);
    if (!result.ok) {
      setAdminLoginError(result.error || 'Invalid Website Admin credentials.');
    }
  };

  const handlePasswordChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassChangeError('');
    setPassChangeSuccess(false);
    setIsUpdatingPass(true);
    const result = await changeWebsiteAdminPassword(
      currentAdminPass,
      newAdminPass,
      newAdminEmail
    );
    setIsUpdatingPass(false);
    if (!result.ok) {
      setPassChangeError(result.error || 'Failed to update Website Admin password.');
      return;
    }
    setPassChangeSuccess(true);
    setCurrentAdminPass('');
    setNewAdminPass('');
    setTimeout(() => {
      setPassChangeSuccess(false);
      setShowLoginPasswordChange(false);
    }, 1800);
  };

  // =========================================================================
  // 1. WEBSITE ADMIN LOGIN ONLY SCREEN (https://printxpress.ai.studio/admin)
  // =========================================================================
  if (!isWebsiteAdminAuthenticated) {
    return (
      <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12 bg-slate-50 no-print">
        <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-7 sm:p-8 shadow-sm space-y-6">
          <div className="space-y-2 text-center">
            <div className="w-11 h-11 rounded-xl bg-slate-950 text-white flex items-center justify-center mx-auto">
              <ShieldCheck className="w-6 h-6 text-emerald-400" />
            </div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-mono text-slate-600">
              <Globe className="w-3 h-3 text-blue-600" />
              <span>https://printxpress.ai.studio/admin</span>
            </div>
            <h1 className="text-xl font-extrabold text-slate-950 font-display pt-1">
              {showLoginPasswordChange
                ? 'Change Website Admin Password'
                : 'Website Admin Login'}
            </h1>
            <p className="text-xs text-slate-500">
              {showLoginPasswordChange
                ? 'Enter your current Website Admin password and set a new password.'
                : 'Sign in to view registered print shops, subscription statuses, payment history, and manage the Plan Payment UPI ID.'}
            </p>
          </div>

          {!showLoginPasswordChange ? (
            <>
              {adminLoginError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {adminLoginError}
                </div>
              )}

              <form onSubmit={handleWebsiteAdminLogin} className="space-y-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                    Website Admin Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      value={adminLoginEmail}
                      onChange={(e) => {
                        setAdminLoginEmail(e.target.value);
                        if (adminLoginError) setAdminLoginError('');
                      }}
                      placeholder="admin@printxpress.in"
                      className="w-full pl-9 pr-3 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-hidden focus:border-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      required
                      value={adminLoginPassword}
                      onChange={(e) => {
                        setAdminLoginPassword(e.target.value);
                        if (adminLoginError) setAdminLoginError('');
                      }}
                      placeholder="Enter Website Admin password"
                      className="w-full pl-9 pr-3 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-hidden focus:border-slate-900"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSigningIn}
                  className="w-full py-3 px-4 bg-slate-950 hover:bg-slate-800 disabled:opacity-60 text-white font-bold text-xs rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{isSigningIn ? 'Signing in...' : 'Login to Website Admin'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>

              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    setPassChangeError('');
                    setShowLoginPasswordChange(true);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Change Website Login Password</span>
                </button>
              </div>
            </>
          ) : (
            <form onSubmit={handlePasswordChangeSubmit} className="space-y-4">
              {passChangeError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {passChangeError}
                </div>
              )}
              {passChangeSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700">
                  Website Admin login password updated!
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                  Website Admin Email
                </label>
                <input
                  type="email"
                  required
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-hidden focus:border-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  value={currentAdminPass}
                  onChange={(e) => setCurrentAdminPass(e.target.value)}
                  placeholder="Enter current password"
                  className="w-full px-3.5 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-hidden focus:border-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                  New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={4}
                  value={newAdminPass}
                  onChange={(e) => setNewAdminPass(e.target.value)}
                  placeholder="Enter new password"
                  className="w-full px-3.5 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-hidden focus:border-slate-900"
                />
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setShowLoginPasswordChange(false)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs cursor-pointer"
                >
                  Back to Login
                </button>
                <button
                  type="submit"
                  disabled={isUpdatingPass}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-slate-950 hover:bg-slate-800 text-white font-bold text-xs cursor-pointer"
                >
                  {isUpdatingPass ? 'Updating...' : 'Save New Password'}
                </button>
              </div>
            </form>
          )}

          <div className="pt-2 border-t border-slate-100 text-center">
            <button
              type="button"
              onClick={() => setCurrentView('kiosk_landing')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Main Website</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. AUTHENTICATED WEBSITE ADMIN DASHBOARD (/admin)
  // =========================================================================
  const handleSavePlatformUpi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!upiInput.trim()) return;
    await updatePlatformUpiId(upiInput.trim());
    setSavedUpiNotice(true);
    setTimeout(() => setSavedUpiNotice(false), 2000);
  };

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    await refreshPlatformOverview();
    setTimeout(() => setIsRefreshing(false), 400);
  };

  const totalShopsCount = registeredShops.length;
  const trialActiveCount = registeredShops.filter(
    (s) => s.subscription?.status === 'trial_active'
  ).length;
  const expiredCount = registeredShops.filter(
    (s) => s.subscription?.status === 'expired'
  ).length;
  const monthlyActiveCount = registeredShops.filter(
    (s) => s.subscription?.status === 'monthly_active'
  ).length;
  const yearlyActiveCount = registeredShops.filter(
    (s) => s.subscription?.status === 'yearly_active'
  ).length;

  const totalVerifiedRevenue = platformTransactions
    .filter((tx) => tx.paymentStatus === 'verified' && tx.amountInr > 0)
    .reduce((sum, tx) => sum + tx.amountInr, 0);

  const filteredShops = registeredShops.filter((shop) => {
    const subStatus = shop.subscription?.status || 'trial_active';
    const matchesStatus =
      statusFilter === 'ALL' ||
      (statusFilter === 'TRIAL_ACTIVE' && subStatus === 'trial_active') ||
      (statusFilter === 'EXPIRED' && subStatus === 'expired') ||
      (statusFilter === 'MONTHLY_ACTIVE' && subStatus === 'monthly_active') ||
      (statusFilter === 'YEARLY_ACTIVE' && subStatus === 'yearly_active');

    const q = searchQuery.trim().toLowerCase();
    const matchesQuery =
      !q ||
      shop.shopName.toLowerCase().includes(q) ||
      shop.email.toLowerCase().includes(q) ||
      shop.location.toLowerCase().includes(q) ||
      shop.planName.toLowerCase().includes(q);
    return matchesStatus && matchesQuery;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8 no-print">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-mono font-bold uppercase tracking-wider">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Website Admin</span>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-[11px] font-mono font-semibold text-blue-700">
              <Globe className="w-3 h-3" />
              <span>https://printxpress.ai.studio/admin</span>
            </span>
            <span className="text-xs font-mono text-slate-500">
              ({websiteAdminEmail})
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-950 font-display">
            Website Admin &amp; Subscription Management
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Monitor trial-active, expired, monthly (₹149), and yearly (₹1,999) subscribers, payment transactions, and Plan Payment UPI ID.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleManualRefresh}
            className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh Data</span>
          </button>

          <button
            type="button"
            onClick={() => setCurrentView('kiosk_landing')}
            className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Main Website</span>
          </button>

          <button
            type="button"
            onClick={logoutWebsiteAdmin}
            className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Logout Admin</span>
          </button>
        </div>
      </div>

      {/* SECTION 0: BACKEND TEST CLOCK SIMULATOR (FOR VERIFYING EXPIRY BEHAVIOR) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono font-bold uppercase text-blue-600">
              Authoritative Backend Clock &amp; Lifecycle Simulator
            </span>
            {testClockOffsetMs > 0 && (
              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-mono text-[10px] font-bold">
                +{Math.round(testClockOffsetMs / (1000 * 60 * 60 * 24))}d Offset Active
              </span>
            )}
          </div>
          <div className="text-xs text-slate-600 font-mono">
            Current Server Time (UTC/Local):{' '}
            <strong className="text-slate-900">
              {new Date(serverCurrentTime).toLocaleString()}
            </strong>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void triggerBackendTestClock('advance_7_days')}
            className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
          >
            +7 Days (Expire 7-Day Trials)
          </button>
          <button
            type="button"
            onClick={() => void triggerBackendTestClock('advance_31_days')}
            className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
          >
            +1 Month (Expire Monthly)
          </button>
          <button
            type="button"
            onClick={() => void triggerBackendTestClock('advance_366_days')}
            className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
          >
            +1 Year (Expire Yearly)
          </button>
          <button
            type="button"
            onClick={() => void triggerBackendTestClock('reset')}
            className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
          >
            Reset Clock to Real Time
          </button>
        </div>
      </div>

      {/* SECTION 1: PLAN PAYMENT UPI ID + WEBSITE ADMIN PASSWORD CHANGE */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1A: UPI ID for Payment of Website Plans */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs flex flex-col justify-between space-y-5">
          <div className="space-y-1.5">
            <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-blue-600 block">
              Plan Subscription Payment Settings
            </span>
            <h2 className="text-lg font-bold text-slate-950 font-display">
              UPI ID for Payment of Website Plans
            </h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              This UPI ID is displayed to print shops when they subscribe to or renew the Monthly Plan (₹149/month) or Yearly Plan (₹1,999/year).
            </p>
          </div>

          <form
            onSubmit={handleSavePlatformUpi}
            className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
          >
            <div className="flex-1">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                Website Admin Plan Payment UPI ID
              </label>
              <input
                type="text"
                required
                value={upiInput}
                onChange={(e) => setUpiInput(e.target.value)}
                placeholder="e.g. yourname@okaxis or 9876543210@ybl"
                className="w-full px-3.5 py-2.5 text-sm font-mono font-semibold border border-slate-300 rounded-xl focus:outline-hidden focus:border-slate-900"
              />
            </div>

            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer h-[42px] shrink-0"
            >
              {savedUpiNotice ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>Saved UPI ID!</span>
                </>
              ) : (
                <span>Save Plan UPI ID</span>
              )}
            </button>
          </form>
        </div>

        {/* Card 1B: Change Website Admin Login Password */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs space-y-4">
          <div className="space-y-1">
            <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-emerald-600 block">
              Website Admin Security
            </span>
            <h2 className="text-lg font-bold text-slate-950 font-display">
              Change Website Login Password
            </h2>
            <p className="text-xs text-slate-500">
              Update your Website Admin login email and password for <span className="font-mono">https://printxpress.ai.studio/admin</span>.
            </p>
          </div>

          {passChangeError && (
            <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {passChangeError}
            </div>
          )}
          {passChangeSuccess && (
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700">
              Website Admin password updated successfully!
            </div>
          )}

          <form onSubmit={handlePasswordChangeSubmit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Admin Email
                </label>
                <input
                  type="email"
                  required
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl focus:outline-hidden focus:border-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={4}
                  value={newAdminPass}
                  onChange={(e) => setNewAdminPass(e.target.value)}
                  placeholder="Enter new password"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl focus:outline-hidden focus:border-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isUpdatingPass}
                className="px-4 py-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 disabled:opacity-60 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{isUpdatingPass ? 'Updating...' : 'Update Website Password'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* SECTION 2: SUBSCRIPTION COHORT SUMMARY CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>All Registered</span>
            <Store className="w-4 h-4 text-slate-900" />
          </div>
          <div className="text-3xl font-extrabold font-mono text-slate-950 tabular-nums">
            {totalShopsCount}
          </div>
          <div className="text-[11px] text-slate-500">Total shops</div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Trial Active</span>
            <Sparkles className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-3xl font-extrabold font-mono text-emerald-700 tabular-nums">
            {trialActiveCount}
          </div>
          <div className="text-[11px] text-slate-500">₹0 • 7 Days</div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Expired Users</span>
            <Lock className="w-4 h-4 text-red-600" />
          </div>
          <div className="text-3xl font-extrabold font-mono text-red-600 tabular-nums">
            {expiredCount}
          </div>
          <div className="text-[11px] text-slate-500">Access suspended</div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Monthly Active</span>
            <IndianRupee className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-3xl font-extrabold font-mono text-blue-700 tabular-nums">
            {monthlyActiveCount}
          </div>
          <div className="text-[11px] text-slate-500">₹149 / month</div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Yearly Active</span>
            <IndianRupee className="w-4 h-4 text-purple-600" />
          </div>
          <div className="text-3xl font-extrabold font-mono text-purple-700 tabular-nums">
            {yearlyActiveCount}
          </div>
          <div className="text-[11px] text-slate-500">₹1,999 / year</div>
        </div>

        <div className="bg-slate-950 text-white p-5 rounded-2xl border border-slate-900 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
            <span>Verified Revenue</span>
            <IndianRupee className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-3xl font-extrabold font-mono text-white tabular-nums">
            ₹{totalVerifiedRevenue.toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-slate-400 font-mono truncate">
            UPI: {platformUpiId}
          </div>
        </div>
      </div>

      {/* SECTION 3: REGISTERED SHOPS, SUBSCRIPTION STATUS & TIMESTAMPS */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
        <div className="p-5 sm:p-6 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-950 font-display">
              Registered Shops &amp; Subscription Validity ({filteredShops.length})
            </h2>
            <p className="text-xs text-slate-500">
              Real-time subscription status, start &amp; expiration timestamps, and one-time trial usage
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Status Filter Pills */}
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl text-xs">
              {(
                [
                  { id: 'ALL', label: 'All Users' },
                  { id: 'TRIAL_ACTIVE', label: 'Trial Active' },
                  { id: 'EXPIRED', label: 'Expired' },
                  { id: 'MONTHLY_ACTIVE', label: '₹149 Monthly' },
                  { id: 'YEARLY_ACTIVE', label: '₹1,999 Yearly' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-white text-slate-950 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search shop, email, plan..."
                className="pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-hidden focus:border-slate-900 w-56"
              />
            </div>
          </div>
        </div>

        {filteredShops.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Store className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-bold text-slate-800">
              No Matching Shops Found
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Registered print shops and their live subscription validity appear here automatically.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-mono uppercase text-slate-500">
                  <th className="py-3.5 px-4">#</th>
                  <th className="py-3.5 px-4">Shop &amp; Email</th>
                  <th className="py-3.5 px-4">Plan &amp; Status</th>
                  <th className="py-3.5 px-4">Trial Used</th>
                  <th className="py-3.5 px-4">Start Timestamp</th>
                  <th className="py-3.5 px-4">Expiration Timestamp</th>
                  <th className="py-3.5 px-4">Shop UPI &amp; Rates</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filteredShops.map((shop, index) => {
                  const sub = shop.subscription;
                  const status = sub?.status || 'trial_active';
                  const statusBadge =
                    status === 'expired'
                      ? 'bg-red-50 text-red-700 border-red-200'
                      : status === 'trial_active'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : status === 'monthly_active'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-purple-50 text-purple-700 border-purple-200';

                  return (
                    <tr key={shop.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-4 px-4 font-mono font-bold text-slate-400 tabular-nums">
                        {index + 1}
                      </td>
                      <td className="py-4 px-4">
                        <div className="font-bold text-slate-950">{shop.shopName}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{shop.email}</div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5">
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span>{shop.location}</span>
                        </div>
                      </td>
                      <td className="py-4 px-4">
                        <div className="font-bold text-slate-900">
                          {sub?.planDisplayName || shop.planName}
                        </div>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-mono font-bold uppercase mt-1 ${statusBadge}`}
                        >
                          {status}
                        </span>
                      </td>
                      <td className="py-4 px-4 font-mono text-[11px]">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                          {sub?.trialUsed !== false ? 'USED (1/1)' : 'ELIGIBLE'}
                        </span>
                      </td>
                      <td className="py-4 px-4 font-mono text-[11px] text-slate-700 tabular-nums">
                        {sub?.subscriptionStartAt
                          ? new Date(sub.subscriptionStartAt).toLocaleString()
                          : new Date(shop.createdAt).toLocaleString()}
                      </td>
                      <td className="py-4 px-4 font-mono text-[11px] text-slate-900 font-semibold tabular-nums">
                        {sub?.subscriptionEndAt
                          ? new Date(sub.subscriptionEndAt).toLocaleString()
                          : '—'}
                      </td>
                      <td className="py-4 px-4 font-mono text-[11px] text-slate-700">
                        <div>{shop.upiId}</div>
                        <div className="text-slate-500">
                          B&amp;W ₹{shop.bwRate} • Color ₹{shop.colorRate}
                        </div>
                      </td>
                      <td className="py-4 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {status !== 'expired' && (
                            <button
                              type="button"
                              onClick={() =>
                                void triggerBackendTestClock('expire_now', shop.email)
                              }
                              className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold cursor-pointer"
                              title="Simulate immediate expiration for this shop"
                            >
                              Expire Now
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => deleteRegisteredShop(shop.id)}
                            className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                            title="Remove Shop"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SECTION 4: PAYMENT HISTORY & SUBSCRIPTION TRANSACTIONS LEDGER */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
        <div className="p-5 sm:p-6 border-b border-slate-200">
          <h2 className="text-lg font-bold text-slate-950 font-display">
            Subscription Payment History &amp; Transactions ({platformTransactions.length})
          </h2>
          <p className="text-xs text-slate-500">
            Audit log of all Free Trial activations, ₹149 Monthly payments, ₹1,999 Yearly payments, and failed/cancelled attempts
          </p>
        </div>

        {platformTransactions.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No subscription transactions recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-mono uppercase text-slate-500">
                  <th className="py-3 px-4">Transaction ID</th>
                  <th className="py-3 px-4">Shop</th>
                  <th className="py-3 px-4">Plan</th>
                  <th className="py-3 px-4">Amount (INR)</th>
                  <th className="py-3 px-4">Status &amp; Signature</th>
                  <th className="py-3 px-4">Payment Timestamp</th>
                  <th className="py-3 px-4">Validity Expiry</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs font-mono">
                {platformTransactions.map((tx) => (
                  <tr key={tx.transactionId} className="hover:bg-slate-50">
                    <td className="py-3.5 px-4 font-bold text-slate-900">
                      {tx.transactionId}
                    </td>
                    <td className="py-3.5 px-4 font-sans">
                      <div className="font-bold text-slate-900">{tx.shopName}</div>
                      <div className="text-[11px] text-slate-500 font-mono">{tx.shopEmail}</div>
                    </td>
                    <td className="py-3.5 px-4 font-sans font-semibold text-slate-800">
                      {tx.planName}
                    </td>
                    <td className="py-3.5 px-4 font-bold text-slate-900 tabular-nums">
                      ₹{tx.amountInr.toLocaleString('en-IN')}
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
                          tx.paymentStatus === 'verified'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-red-50 text-red-700 border-red-200'
                        }`}
                      >
                        {tx.paymentStatus} {tx.signatureVerified ? '• HMAC OK' : ''}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-[11px] text-slate-600 tabular-nums">
                      {new Date(tx.paidAt).toLocaleString()}
                    </td>
                    <td className="py-3.5 px-4 text-[11px] text-slate-800 font-semibold tabular-nums">
                      {new Date(tx.validUntil).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
