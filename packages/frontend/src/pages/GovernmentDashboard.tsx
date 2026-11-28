import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';
import { BlockchainTxBadge } from '../components/BlockchainTxBadge';
import { Modal } from '../components/Modal';
import {
  FileText,
  Plus,
  Building2,
  Users,
  Award,
  Calendar,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from 'lucide-react';

export const GovernmentDashboard: React.FC = () => {
  const { user } = useAuth();
  const [tenders, setTenders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Modal states
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [awardModalOpen, setAwardModalOpen] = useState(false);
  const [selectedTender, setSelectedTender] = useState<any>(null);

  // Form states for Create Tender
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [budgetRupees, setBudgetRupees] = useState('');
  const [category, setCategory] = useState('Roads & Highways');
  const [location, setLocation] = useState('Pune District, Maharashtra');
  const [closingDays, setClosingDays] = useState('14');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form states for Award Tender
  const [selectedContractorId, setSelectedContractorId] = useState('contractor-apex-001');
  const [awardedRupees, setAwardedRupees] = useState('');
  const [awardReason, setAwardReason] = useState('Lowest qualified responsive bidder (L1).');

  useEffect(() => {
    fetchTenders();
  }, []);

  const fetchTenders = async () => {
    setLoading(true);
    try {
      const res = await api.get('/tenders');
      if (res.data.success) {
        setTenders(res.data.data);
      }
    } catch (err) {
      console.error('Failed to load tenders:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateTender = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const closingDate = new Date(Date.now() + parseInt(closingDays) * 24 * 3600 * 1000);
      await api.post('/tenders', {
        title,
        description,
        estimatedBudgetRupees: parseFloat(budgetRupees),
        category,
        location,
        bidClosingDate: closingDate,
      });
      setCreateModalOpen(false);
      setTitle('');
      setDescription('');
      setBudgetRupees('');
      fetchTenders();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to create tender.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePublishTender = async (id: string) => {
    if (!window.confirm('Are you sure you want to publish this tender to the public portal and anchor it on the blockchain?')) return;
    try {
      await api.post(`/tenders/${id}/publish`, {
        blockchainTxHash: '0x' + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(''),
      });
      fetchTenders();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to publish tender.');
    }
  };

  const handleAwardTender = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTender) return;
    setIsSubmitting(true);
    try {
      await api.post(`/tenders/${selectedTender.id}/award`, {
        contractorId: selectedContractorId,
        awardedAmountRupees: parseFloat(awardedRupees),
        awardReason,
        blockchainTxHash: '0x' + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(''),
      });
      setAwardModalOpen(false);
      fetchTenders();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to award tender.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const openAwardModal = (tender: any) => {
    setSelectedTender(tender);
    setAwardedRupees(tender.estimatedBudgetRupees || '4850000');
    setAwardModalOpen(true);
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Header */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-bold text-brand-800 bg-brand-50 px-2.5 py-0.5 rounded uppercase">
                {user?.role.replace('_', ' ')}
              </span>
              <span className="text-xs text-slate-400">•</span>
              <span className="text-xs text-slate-500">{user?.fullName}</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900">Government Procurement & Tender Dashboard</h1>
          </div>

          <button
            onClick={() => setCreateModalOpen(true)}
            className="px-4 py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white text-xs shadow-sm flex items-center space-x-1.5 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Create New Public Tender</span>
          </button>
        </div>

        {/* Tenders Table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-100 flex justify-between items-center">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Department Tenders Management</h3>
              <p className="text-xs text-slate-500">Create, publish, evaluate sealed bids, and record contractor awards</p>
            </div>
            <span className="text-xs font-semibold text-slate-500">{tenders.length} Tender(s)</span>
          </div>

          {loading ? (
            <div className="py-12 flex justify-center items-center text-slate-400 text-xs space-x-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
              <span>Loading department tenders...</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="py-3 px-4">Tender Number</th>
                    <th className="py-3 px-4">Title</th>
                    <th className="py-3 px-4">Approved Budget</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Closing Date</th>
                    <th className="py-3 px-4">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {tenders.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/60">
                      <td className="py-3.5 px-4 font-mono font-bold text-brand-800">
                        {t.tenderNumber}
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-slate-900 max-w-xs">
                        <div className="line-clamp-1">{t.title}</div>
                        <div className="text-[10px] text-slate-400 font-normal">{t.category}</div>
                      </td>
                      <td className="py-3.5 px-4 font-bold text-slate-900">
                        {t.estimatedBudgetFormatted}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge status={t.status} />
                      </td>
                      <td className="py-3.5 px-4 text-slate-500">
                        {new Date(t.bidClosingDate).toLocaleDateString('en-IN')}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center space-x-2">
                          {t.status === 'DRAFT' && (
                            <button
                              onClick={() => handlePublishTender(t.id)}
                              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-semibold"
                            >
                              Publish to Portal
                            </button>
                          )}
                          {(t.status === 'PUBLISHED' || t.status === 'EVALUATION') && (
                            <button
                              onClick={() => openAwardModal(t)}
                              className="px-2.5 py-1 bg-brand-800 hover:bg-brand-900 text-white rounded-md text-[11px] font-semibold"
                            >
                              Record Award (L1)
                            </button>
                          )}
                          {t.status === 'AWARDED' && (
                            <span className="text-[11px] text-emerald-700 font-semibold flex items-center space-x-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Awarded</span>
                            </span>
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

      {/* Create Tender Modal */}
      <Modal
        isOpen={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="Draft New Public Tender"
        subtitle="Specify tender scope, sanctioned budget, and bidding window."
      >
        <form onSubmit={handleCreateTender} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Tender Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. 4.5km Highway Link Road Construction"
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Estimated Budget (INR Rupees)</label>
            <input
              type="number"
              value={budgetRupees}
              onChange={(e) => setBudgetRupees(e.target.value)}
              placeholder="e.g. 5000000 (₹50,00,000)"
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full p-2.5 border border-slate-200 rounded-xl bg-slate-50 outline-none"
              >
                <option value="Roads & Highways">Roads & Highways</option>
                <option value="Water Resources">Water Resources & Irrigation</option>
                <option value="Civic Infrastructure">Civic Infrastructure</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Bidding Period (Days)</label>
              <input
                type="number"
                value={closingDays}
                onChange={(e) => setClosingDays(e.target.value)}
                min="1"
                max="90"
                className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Detailed Technical Scope</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="Specify grading, drainage culverts, bituminous wearing coat, and MoRTH quality requirements..."
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            ></textarea>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Drafting Tender...' : 'Save Tender Draft'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Award Modal */}
      <Modal
        isOpen={awardModalOpen}
        onClose={() => setAwardModalOpen(false)}
        title={`Award Tender: ${selectedTender?.tenderNumber}`}
        subtitle="Select the verified L1 contractor and record the contract on-chain."
      >
        <form onSubmit={handleAwardTender} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Winning Contractor</label>
            <select
              value={selectedContractorId}
              onChange={(e) => setSelectedContractorId(e.target.value)}
              className="w-full p-2.5 border border-slate-200 rounded-xl bg-slate-50 outline-none"
            >
              <option value="contractor-apex-001">Apex Infra Projects Pvt Ltd (CIN-U45200MH2014PTC254890)</option>
              <option value="contractor-bharat-002">Bharat Infrastructure Consortium (CIN-U45201DL2016PTC301245)</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Awarded Contract Value (INR Rupees)</label>
            <input
              type="number"
              value={awardedRupees}
              onChange={(e) => setAwardedRupees(e.target.value)}
              placeholder="4850000"
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Official Award Justification</label>
            <textarea
              value={awardReason}
              onChange={(e) => setAwardReason(e.target.value)}
              rows={2}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            ></textarea>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 rounded-xl font-semibold bg-emerald-700 hover:bg-emerald-800 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Recording Award...' : 'Confirm Contractor Award & Initialize Project'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
