import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import {
  ShieldCheck,
  Search,
  ArrowRight,
  TrendingUp,
  FileCheck2,
  Lock,
  Layers,
  CheckCircle,
  Building2,
} from 'lucide-react';

export const LandingPage: React.FC = () => {
  const [featuredProjectId, setFeaturedProjectId] = useState<string>('prj-pwd-042');
  const [overview, setOverview] = useState<any>({
    totalTenders: 2,
    activeTenders: 1,
    awardedTenders: 1,
    activeProjects: 1,
    completedMilestones: 1,
    totalBudgetFormatted: '₹85,00,000',
    totalSettledFormatted: '₹10,00,000',
  });

  useEffect(() => {
    api
      .get('/public/overview')
      .then((res) => {
        if (res.data.success) {
          setOverview(res.data.data);
        }
      })
      .catch((err) => console.log('Using initial stats:', err));

    api
      .get('/projects')
      .then((res) => {
        if (res.data.success && Array.isArray(res.data.data) && res.data.data.length > 0) {
          const roadProj = res.data.data.find((p: any) => p.projectCode === 'PRJ/2026/PWD/042') || res.data.data[0];
          if (roadProj?.id) setFeaturedProjectId(roadProj.id);
        }
      })
      .catch(() => {});
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Hero Section */}
      <section className="relative bg-gradient-to-b from-slate-900 via-slate-900 to-slate-800 text-white pt-20 pb-24 overflow-hidden border-b border-slate-800">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#1e293b15_1px,transparent_1px),linear-gradient(to_bottom,#1e293b15_1px,transparent_1px)] bg-[size:32px_32px]"></div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10 text-center">
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-slate-800/80 border border-slate-700/80 text-xs font-medium text-emerald-400 mb-6 backdrop-blur-sm">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
            <span>Tamper-Evident Public Procurement Infrastructure</span>
          </div>

          <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight max-w-4xl mx-auto leading-tight">
            Every Tender. Every Milestone.{' '}
            <span className="hero-gradient-text font-extrabold">
              Every Rupee.
            </span>{' '}
            Traceable.
          </h1>

          <p className="mt-6 text-base sm:text-lg text-slate-300 max-w-2xl mx-auto leading-relaxed">
            TenderTrace bridges government procurement, physical engineer inspection, and authorized banking settlements with Ethereum smart contracts. Built for citizens, contractors, and auditors.
          </p>

          <div className="mt-10 flex flex-col sm:flex-row items-center justify-center gap-4">
            <Link
              to="/transparency"
              className="w-full sm:w-auto px-6 py-3.5 rounded-xl font-semibold bg-accent-600 hover:bg-accent-700 text-white shadow-lg shadow-accent-600/20 flex items-center justify-center space-x-2 transition-all transform hover:-translate-y-0.5"
            >
              <Search className="w-4 h-4" />
              <span>Explore Public Tenders</span>
              <ArrowRight className="w-4 h-4 ml-1" />
            </Link>

            <Link
              to="/login"
              className="w-full sm:w-auto px-6 py-3.5 rounded-xl font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 shadow-md flex items-center justify-center space-x-2 transition-all"
            >
              <span>Access Role Dashboard</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Real Platform Statistics (Backed by Database Truth) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 -mt-10 relative z-20 w-full">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bg-white rounded-2xl p-6 shadow-xl border border-slate-200/80">
          <div className="p-4 border-r border-slate-100 last:border-none">
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Total Recorded Tenders
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1">
              {overview.totalTenders}
            </div>
            <div className="text-[11px] text-emerald-600 font-medium mt-1">
              {overview.activeTenders} active tender bidding
            </div>
          </div>

          <div className="p-4 border-r border-slate-100 last:border-none">
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Total Approved Budget
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-brand-900 mt-1">
              {overview.totalBudgetFormatted}
            </div>
            <div className="text-[11px] text-slate-500 font-medium mt-1">
              Paise-accurate accounting
            </div>
          </div>

          <div className="p-4 border-r border-slate-100 last:border-none">
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Settled Bank Payments
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-emerald-700 mt-1">
              {overview.totalSettledFormatted}
            </div>
            <div className="text-[11px] text-emerald-600 font-medium mt-1">
              Confirmed external NEFT/UTR
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Completed Milestones
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1">
              {overview.completedMilestones}
            </div>
            <div className="text-[11px] text-accent-700 font-medium mt-1">
              Verified by physical inspection
            </div>
          </div>
        </div>
      </section>

      {/* How It Works Flow */}
      <section className="py-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <div className="text-xs font-bold text-accent-700 uppercase tracking-widest">
            End-to-End Integrity Workflow
          </div>
          <h2 className="text-3xl font-bold text-slate-900 mt-2">
            How TenderTrace Enforces Public Accountability
          </h2>
          <p className="text-slate-600 text-sm mt-3">
            A seamless bridge between administrative approvals, physical engineer inspection, and authorized banking settlements.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          {/* Step 1 */}
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm relative group hover:border-brand-500 transition-colors">
            <div className="w-12 h-12 rounded-xl bg-brand-50 text-brand-700 flex items-center justify-center font-bold text-lg mb-4">
              01
            </div>
            <h3 className="font-bold text-slate-900 text-base">RFP Drafting & Publication</h3>
            <p className="text-slate-600 text-xs mt-2 leading-relaxed">
              Government department drafts tender specifications. On publication, the tender hash is anchored to the Ethereum smart contract.
            </p>
          </div>

          {/* Step 2 */}
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm relative group hover:border-brand-500 transition-colors">
            <div className="w-12 h-12 rounded-xl bg-accent-50 text-accent-700 flex items-center justify-center font-bold text-lg mb-4">
              02
            </div>
            <h3 className="font-bold text-slate-900 text-base">Sealed-Bid Commit & Reveal</h3>
            <p className="text-slate-600 text-xs mt-2 leading-relaxed">
              Contractors submit cryptographic commitments (<code className="text-[10px] bg-slate-100 p-0.5 rounded">hash(amount, nonce)</code>). Bids remain sealed until the bidding window closes.
            </p>
          </div>

          {/* Step 3 */}
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm relative group hover:border-brand-500 transition-colors">
            <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center font-bold text-lg mb-4">
              03
            </div>
            <h3 className="font-bold text-slate-900 text-base">Physical Inspection</h3>
            <p className="text-slate-600 text-xs mt-2 leading-relaxed">
              Work progress evidence is geo-tagged and hashed. An authorized engineer conducts physical quality tests and submits a binding inspection report.
            </p>
          </div>

          {/* Step 4 */}
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm relative group hover:border-brand-500 transition-colors">
            <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center font-bold text-lg mb-4">
              04
            </div>
            <h3 className="font-bold text-slate-900 text-base">Settlement Confirmation</h3>
            <p className="text-slate-600 text-xs mt-2 leading-relaxed">
              Finance Treasury processes actual INR payments through authorized banking channels (NEFT/RTGS). UTR references are permanently anchored to the blockchain.
            </p>
          </div>
        </div>
      </section>

      {/* Featured Real-World Project: ₹50 Lakh Road Demonstration */}
      <section className="py-12 bg-slate-100/80 border-y border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8">
            <div className="flex flex-col lg:flex-row justify-between lg:items-center gap-6">
              <div className="space-y-2">
                <div className="inline-flex items-center space-x-2 text-xs font-semibold text-brand-700 bg-brand-50 px-2.5 py-1 rounded-md">
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Featured Infrastructure Project (Active Tracking)</span>
                </div>
                <h3 className="text-2xl font-bold text-slate-900">
                  Construction of 4.5km Highway Link Road (Hinjawadi Phase 3)
                </h3>
                <p className="text-slate-600 text-xs max-w-2xl leading-relaxed">
                  Project Code: <span className="font-mono font-semibold">PRJ/2026/PWD/042</span> • Department: Public Works Department • Awarded to Apex Infra Projects Pvt Ltd (L1 Winner at ₹48,50,000).
                </p>
              </div>

              <div className="flex items-center space-x-3">
                <Link
                  to={`/projects/${featuredProjectId}`}
                  className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white shadow-sm flex items-center space-x-1.5 transition-colors"
                >
                  <span>Inspect Project Milestones</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>

            {/* Milestones Snapshot */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 mt-8 pt-6 border-t border-slate-100">
              <div className="p-3 bg-emerald-50/60 border border-emerald-200 rounded-xl">
                <div className="text-[11px] font-semibold text-emerald-800">Milestone 1 (₹10 Lakh)</div>
                <div className="text-xs font-bold text-emerald-900 mt-0.5">Subgrade Compaction</div>
                <div className="text-[10px] text-emerald-700 mt-1 flex items-center space-x-1">
                  <CheckCircle className="w-3 h-3 text-emerald-600" />
                  <span>SETTLED (UTR Confirmed)</span>
                </div>
              </div>

              <div className="p-3 bg-blue-50/60 border border-blue-200 rounded-xl">
                <div className="text-[11px] font-semibold text-blue-800">Milestone 2 (₹14 Lakh)</div>
                <div className="text-xs font-bold text-blue-900 mt-0.5">GSB & Culverts</div>
                <div className="text-[10px] text-blue-700 mt-1 flex items-center space-x-1">
                  <CheckCircle className="w-3 h-3 text-blue-600" />
                  <span>APPROVED (Disbursement)</span>
                </div>
              </div>

              <div className="p-3 bg-amber-50/60 border border-amber-200 rounded-xl">
                <div className="text-[11px] font-semibold text-amber-800">Milestone 3 (₹14.5 Lakh)</div>
                <div className="text-xs font-bold text-amber-900 mt-0.5">Dense Bituminous Macadam</div>
                <div className="text-[10px] text-amber-700 mt-1 flex items-center space-x-1">
                  <Layers className="w-3 h-3 text-amber-600" />
                  <span>SUBMITTED (Under Inspection)</span>
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <div className="text-[11px] font-semibold text-slate-600">Milestone 4 (₹10 Lakh)</div>
                <div className="text-xs font-bold text-slate-800 mt-0.5">Wearing Coat & Signage</div>
                <div className="text-[10px] text-slate-500 mt-1 flex items-center space-x-1">
                  <Lock className="w-3 h-3 text-slate-400" />
                  <span>PENDING PREVIOUS STAGE</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Core Architectural Pillars */}
      <section className="py-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <div className="space-y-3">
            <div className="w-10 h-10 rounded-xl bg-brand-50 text-brand-700 flex items-center justify-center">
              <FileCheck2 className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Zero Floating-Point Financials</h3>
            <p className="text-slate-600 text-xs leading-relaxed">
              Every monetary transaction is tracked in integer paise (1 INR = 100 paise) preventing rounding leakage. Disbursed funds can never mathematically exceed allocated budget ceilings.
            </p>
          </div>

          <div className="space-y-3">
            <div className="w-10 h-10 rounded-xl bg-accent-50 text-accent-700 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Sealed-Bid Cryptography</h3>
            <p className="text-slate-600 text-xs leading-relaxed">
              Contractors commit cryptographic hashes during bidding. Bids cannot be leaked, altered, or front-run before the formal opening ceremony.
            </p>
          </div>

          <div className="space-y-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center">
              <TrendingUp className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Citizen Transparency First</h3>
            <p className="text-slate-600 text-xs leading-relaxed">
              Any member of the public can search tenders, view inspection proofs, check settled payments, and verify transaction receipts without a crypto wallet or technical knowledge.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
