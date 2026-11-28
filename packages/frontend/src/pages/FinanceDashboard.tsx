import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';
import { BlockchainTxBadge } from '../components/BlockchainTxBadge';
import { Modal } from '../components/Modal';
import {
  CreditCard,
  CheckCircle2,
  AlertCircle,
  Building2,
  DollarSign,
  TrendingDown,
  ShieldCheck,
  Loader2,
} from 'lucide-react';

export const FinanceDashboard: React.FC = () => {
  const { user } = useAuth();
  const [payments, setPayments] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Settlement Modal
  const [settleModalOpen, setSettleModalOpen] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState<any>(null);
  const [bankReference, setBankReference] = useState('');
  const [isSimulated, setIsSimulated] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [paymentsRes, summaryRes] = await Promise.all([
        api.get('/payments'),
        api.get('/payments/projects/prj-pwd-042/summary'),
      ]);
      if (paymentsRes.data.success) setPayments(paymentsRes.data.data);
      if (summaryRes.data.success) setSummary(summaryRes.data.data);
    } catch (err) {
      console.error('Failed to load finance data:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleApprovePayment = async (id: string) => {
    if (!window.confirm('Authorize this milestone payment disbursement from the treasury?')) return;
    try {
      await api.post(`/payments/${id}/approve`, {
        comments: 'Disbursement authorized by Treasury Accounts Officer.',
        blockchainTxHash: '0x' + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(''),
      });
      fetchData();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to approve payment.');
    }
  };

  const openSettleModal = (payment: any) => {
    setSelectedPayment(payment);
    setBankReference(`RBI-NEFT-${new Date().getFullYear()}1128-${Math.floor(100000 + Math.random() * 900000)}`);
    setIsSimulated(true);
    setSettleModalOpen(true);
  };

  const handleConfirmSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPayment) return;
    setIsSubmitting(true);

    try {
      await api.post(`/payments/${selectedPayment.id}/settle`, {
        externalBankReference: bankReference,
        isSimulated,
        blockchainTxHash: '0x' + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(''),
      });
      alert('External INR bank settlement confirmed and anchored to blockchain ledger!');
      setSettleModalOpen(false);
      fetchData();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to confirm settlement.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Header */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-bold text-teal-800 bg-teal-50 px-2.5 py-0.5 rounded uppercase">
                Finance & Treasury Officer
              </span>
              <span className="text-xs text-slate-400">•</span>
              <span className="text-xs text-slate-500">{user?.fullName}</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900">Treasury Disbursement & Settlement Dashboard</h1>
          </div>
        </div>

        {/* Treasury Metrics Cards */}
        {summary && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Sanctioned Project Budget</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1">
                {summary.totalBudgetFormatted}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">Paise-precision limit</div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Approved for Disbursement</div>
              <div className="text-2xl font-extrabold text-blue-700 mt-1">
                {summary.approvedFormatted}
              </div>
              <div className="text-[11px] text-blue-600 mt-0.5">Awaiting bank UTR reference</div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Settled Bank Payments</div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1">
                {summary.settledFormatted}
              </div>
              <div className="text-[11px] text-emerald-600 mt-0.5">Confirmed NEFT/RTGS</div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Remaining Budget Balance</div>
              <div className="text-2xl font-extrabold text-brand-900 mt-1">
                {summary.remainingBudgetFormatted}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">Safe ceiling invariant</div>
            </div>
          </div>
        )}

        {/* Payments Queue Table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-100 flex justify-between items-center">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Disbursement Requests & Settlements</h3>
              <p className="text-xs text-slate-500">
                Review milestone claims, authorize treasury funds, and record confirmed external bank UTRs
              </p>
            </div>
            <span className="text-xs font-semibold text-slate-500">{payments.length} Payment Record(s)</span>
          </div>

          {loading ? (
            <div className="py-12 flex justify-center items-center text-slate-400 text-xs space-x-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
              <span>Loading treasury payments...</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="py-3 px-4">Payment Reference</th>
                    <th className="py-3 px-4">Milestone</th>
                    <th className="py-3 px-4">Amount</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">External Bank Reference</th>
                    <th className="py-3 px-4">Treasury Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {payments.map((py) => (
                    <tr key={py.id} className="hover:bg-slate-50/60">
                      <td className="py-3.5 px-4 font-mono font-bold text-brand-900">
                        {py.paymentReference}
                      </td>
                      <td className="py-3.5 px-4 font-medium text-slate-800">
                        {py.milestone?.title || 'Milestone Settlement'}
                      </td>
                      <td className="py-3.5 px-4 font-extrabold text-slate-900">
                        {py.amountFormatted}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge status={py.status} />
                      </td>
                      <td className="py-3.5 px-4">
                        {py.externalBankReference ? (
                          <div className="font-mono text-[11px] text-slate-700">
                            <div>{py.externalBankReference}</div>
                            {py.isSimulated && (
                              <span className="text-[9px] text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                                Simulated Transfer
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">Pending Bank Transfer</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center space-x-2">
                          {py.status === 'REQUESTED' && (
                            <button
                              onClick={() => handleApprovePayment(py.id)}
                              className="px-2.5 py-1 bg-brand-800 hover:bg-brand-900 text-white rounded-md text-[11px] font-semibold"
                            >
                              Authorize Payment
                            </button>
                          )}
                          {py.status === 'APPROVED' && (
                            <button
                              onClick={() => openSettleModal(py)}
                              className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-md text-[11px] font-semibold flex items-center space-x-1"
                            >
                              <CreditCard className="w-3 h-3" />
                              <span>Record Settlement</span>
                            </button>
                          )}
                          {py.status === 'SETTLED' && (
                            <BlockchainTxBadge txHash={py.blockchainTxHash} />
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Record Bank Settlement Modal */}
      <Modal
        isOpen={settleModalOpen}
        onClose={() => setSettleModalOpen(false)}
        title={`Record Confirmed INR Settlement: ${selectedPayment?.paymentReference}`}
        subtitle="Confirm that funds were transferred through the authorized banking system (NEFT/RTGS)."
      >
        <form onSubmit={handleConfirmSettlement} className="space-y-4 text-xs">
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900">
            <div className="font-bold">Amount to Settle: {selectedPayment?.amountFormatted}</div>
            <div className="text-[11px] text-emerald-700 mt-0.5">
              Strict Rule: Actual payments remain in INR through the banking system.
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              External Banking Reference (UTR / NEFT Confirmation)
            </label>
            <input
              type="text"
              value={bankReference}
              onChange={(e) => setBankReference(e.target.value)}
              required
              placeholder="e.g. RBI-NEFT-20261128-0098231"
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none font-mono"
            />
          </div>

          <div className="flex items-center space-x-2 pt-1">
            <input
              type="checkbox"
              id="isSimulated"
              checked={isSimulated}
              onChange={(e) => setIsSimulated(e.target.checked)}
              className="rounded text-brand-600 focus:ring-brand-500"
            />
            <label htmlFor="isSimulated" className="text-slate-700 font-medium cursor-pointer">
              Mark as Simulated Bank Settlement (Mandatory for test environment)
            </label>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 rounded-xl font-semibold bg-emerald-700 hover:bg-emerald-800 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Recording on Ledger...' : 'Mark Payment SETTLED & Anchor on-chain'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
