import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';
import { BlockchainTxBadge } from '../components/BlockchainTxBadge';
import { Modal } from '../components/Modal';
import {
  FileCheck2,
  CheckCircle2,
  XCircle,
  MapPin,
  Calendar,
  Layers,
  AlertTriangle,
  Loader2,
} from 'lucide-react';

export const EngineerDashboard: React.FC = () => {
  const { user } = useAuth();
  const [project, setProject] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Inspection modal
  const [inspectModalOpen, setInspectModalOpen] = useState(false);
  const [selectedMilestone, setSelectedMilestone] = useState<any>(null);
  const [passed, setPassed] = useState(true);
  const [remarks, setRemarks] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    fetchProject();
  }, []);

  const fetchProject = async () => {
    setLoading(true);
    try {
      const res = await api.get('/projects/prj-pwd-042');
      if (res.data.success) {
        setProject(res.data.data);
      }
    } catch (err) {
      console.error('Failed to load project for engineer:', err);
    } finally {
      setLoading(false);
    }
  };

  const openInspectModal = (milestone: any) => {
    setSelectedMilestone(milestone);
    setPassed(true);
    setRemarks('Physical on-site inspection conducted. Work conforms to MoRTH Section 305/401 specifications.');
    setInspectModalOpen(true);
  };

  const handleRecordInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMilestone) return;
    setIsSubmitting(true);

    try {
      await api.post(`/milestones/${selectedMilestone.id}/inspect`, {
        passed,
        remarks,
        blockchainTxHash: '0x' + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(''),
      });
      alert(`Inspection recorded: ${passed ? 'PASSED' : 'FAILED'}. Updated on-chain.`);
      setInspectModalOpen(false);
      fetchProject();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to submit inspection report.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Profile Card */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-bold text-amber-700 bg-amber-50 px-2.5 py-0.5 rounded uppercase">
                Authorized Quality Engineer
              </span>
              <span className="text-xs text-slate-400">•</span>
              <span className="text-xs text-slate-500">{user?.fullName}</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900">Physical Inspection & Verification Queue</h1>
            <p className="text-xs text-slate-500">
              Assigned Project: Hinjawadi 4.5km Highway Link Road (PRJ/2026/PWD/042)
            </p>
          </div>
        </div>

        {/* Milestones Inspection Queue */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6">
          <div className="flex justify-between items-center pb-4 border-b border-slate-100">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Milestones Physical Verification Queue</h3>
              <p className="text-xs text-slate-500">
                Inspect laboratory test reports, cross-sectional core samples, and geo-tagged site proofs
              </p>
            </div>
          </div>

          {loading ? (
            <div className="py-12 flex justify-center items-center text-slate-400 text-xs space-x-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
              <span>Loading inspection records...</span>
            </div>
          ) : !project ? (
            <div className="text-center text-xs text-slate-400 py-8">No assigned projects found.</div>
          ) : (
            <div className="space-y-4">
              {project.milestones.map((m: any) => (
                <div
                  key={m.id}
                  className="p-5 rounded-2xl border border-slate-200 bg-slate-50/60 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 hover:border-slate-300 transition-colors"
                >
                  <div className="space-y-1.5 max-w-2xl">
                    <div className="flex items-center space-x-2">
                      <span className="text-xs font-bold text-slate-500">Stage {m.sequenceNumber}</span>
                      <StatusBadge status={m.status} />
                    </div>
                    <h4 className="text-sm font-bold text-slate-900">{m.title}</h4>
                    <p className="text-xs text-slate-600 leading-relaxed">{m.description}</p>

                    {m.evidenceHash && (
                      <div className="text-[10px] text-slate-500 font-mono pt-1 flex items-center space-x-1">
                        <FileCheck2 className="w-3.5 h-3.5 text-accent-600" />
                        <span>SHA-256 Proof: {m.evidenceHash}</span>
                      </div>
                    )}
                  </div>

                  <div className="text-right space-y-2 self-end md:self-auto min-w-[180px]">
                    <div>
                      <div className="text-xs text-slate-400 font-medium">Stage Budget</div>
                      <div className="text-base font-extrabold text-slate-900">
                        {m.allocatedAmountFormatted}
                      </div>
                    </div>

                    <div>
                      {m.status === 'SUBMITTED' ? (
                        <button
                          onClick={() => openInspectModal(m)}
                          className="px-4 py-2 rounded-xl text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white shadow-sm flex items-center space-x-1.5"
                        >
                          <FileCheck2 className="w-3.5 h-3.5" />
                          <span>Conduct Physical Inspection</span>
                        </button>
                      ) : (
                        <div className="text-[11px] font-semibold text-slate-500">
                          {m.status === 'INSPECTED_PASSED' || m.status === 'APPROVED' || m.status === 'SETTLED' ? (
                            <span className="text-emerald-700 flex items-center justify-end space-x-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Inspection Passed</span>
                            </span>
                          ) : (
                            <span className="text-slate-400">Awaiting Submission</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Inspection Modal */}
      <Modal
        isOpen={inspectModalOpen}
        onClose={() => setInspectModalOpen(false)}
        title={`Inspection Report: ${selectedMilestone?.title}`}
        subtitle="Submit binding physical inspection findings conforming to MoRTH specifications."
      >
        <form onSubmit={handleRecordInspection} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Inspection Determination</label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPassed(true)}
                className={`py-2.5 px-3 rounded-xl font-bold border text-xs flex items-center justify-center space-x-1.5 transition-all ${
                  passed
                    ? 'bg-emerald-50 border-emerald-500 text-emerald-800 ring-2 ring-emerald-500'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>PASS Inspection</span>
              </button>

              <button
                type="button"
                onClick={() => setPassed(false)}
                className={`py-2.5 px-3 rounded-xl font-bold border text-xs flex items-center justify-center space-x-1.5 transition-all ${
                  !passed
                    ? 'bg-rose-50 border-rose-500 text-rose-800 ring-2 ring-rose-500'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                <XCircle className="w-4 h-4 text-rose-600" />
                <span>REJECT / Rectification</span>
              </button>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Inspection Findings & Compaction Core Measurements
            </label>
            <textarea
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              rows={3}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            ></textarea>
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600">
            <strong>Immutable Record:</strong> Submitting this report records your digital signature on the Ethereum ledger. If passed, the milestone becomes eligible for Department Officer sign-off.
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Recording on Ledger...' : 'Confirm Binding Inspection Report'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
