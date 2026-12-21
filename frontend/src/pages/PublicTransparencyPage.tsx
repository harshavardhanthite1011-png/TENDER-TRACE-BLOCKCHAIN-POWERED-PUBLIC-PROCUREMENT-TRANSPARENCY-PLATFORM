import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { StatusBadge } from '../components/StatusBadge';
import { BlockchainTxBadge } from '../components/BlockchainTxBadge';
import { Modal } from '../components/Modal';
import {
  Search,
  Building2,
  Layers,
  ArrowRight,
  ShieldCheck,
  MessageSquarePlus,
  CheckCircle2,
  Loader2,
} from 'lucide-react';

export const PublicTransparencyPage: React.FC = () => {
  const [tenders, setTenders] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Grievance modal
  const [complaintModalOpen, setComplaintModalOpen] = useState(false);
  const [complaintProjectId, setComplaintProjectId] = useState('');
  const [complaintSubject, setComplaintSubject] = useState('');
  const [complaintDescription, setComplaintDescription] = useState('');
  const [complaintCitizenName, setComplaintCitizenName] = useState('');
  const [complaintEmail, setComplaintEmail] = useState('');
  const [submittingGrievance, setSubmittingGrievance] = useState(false);
  const [grievanceSuccess, setGrievanceSuccess] = useState(false);

  useEffect(() => {
    fetchData();
  }, [searchQuery, selectedStatus, selectedCategory]);

  const fetchData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [tendersRes, projectsRes] = await Promise.all([
        api.get('/public/tenders', {
          params: {
            search: searchQuery || undefined,
            status: selectedStatus || undefined,
            category: selectedCategory || undefined,
          },
        }),
        api.get('/projects'),
      ]);

      if (tendersRes.data.success) {
        setTenders(tendersRes.data.data);
      }
      if (projectsRes.data.success) {
        setProjects(projectsRes.data.data);
      }
    } catch (err) {
      console.error('Failed to load public portal data:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingGrievance(true);
    try {
      await api.post('/public/complaints', {
        projectId: complaintProjectId || (projects[0] ? projects[0].id : 'prj-pwd-042'),
        citizenName: complaintCitizenName,
        contactEmail: complaintEmail,
        subject: complaintSubject,
        description: complaintDescription,
      });
      setGrievanceSuccess(true);
      setTimeout(() => {
        setGrievanceSuccess(false);
        setComplaintModalOpen(false);
        setComplaintSubject('');
        setComplaintDescription('');
      }, 2000);
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to submit grievance.');
    } finally {
      setSubmittingGrievance(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        {/* Top Citizen Header */}
        <div className="bg-gradient-to-r from-slate-900 to-brand-900 rounded-3xl p-8 text-white shadow-xl flex flex-col md:flex-row justify-between md:items-center gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center space-x-2 text-xs font-semibold text-emerald-400 bg-slate-800/80 px-3 py-1 rounded-full border border-slate-700">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Public Accountability Portal (Zero Wallet Required)</span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight">Citizen Procurement Explorer</h1>
            <p className="text-slate-300 text-xs max-w-2xl leading-relaxed">
              Every citizen can inspect government procurement tenders, contractor bids, physical inspection results, and verified external INR bank settlement references.
            </p>
          </div>

          <button
            onClick={() => setComplaintModalOpen(true)}
            className="px-5 py-3 rounded-xl font-semibold bg-accent-600 hover:bg-accent-700 text-white text-xs shadow-md flex items-center space-x-2 transition-all self-start md:self-auto"
          >
            <MessageSquarePlus className="w-4 h-4" />
            <span>File Citizen Grievance</span>
          </button>
        </div>

        {/* Search & Filters */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm grid grid-cols-1 md:grid-cols-4 gap-4 items-center">
          <div className="md:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by Tender ID (e.g. TN/PWD/2026/089), title, or location..."
              className="w-full pl-10 pr-4 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-brand-500 outline-none"
            />
          </div>

          <div>
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="w-full py-2.5 px-3 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-brand-500 outline-none text-slate-700"
            >
              <option value="">All Tender Statuses</option>
              <option value="PUBLISHED">Active (PUBLISHED)</option>
              <option value="AWARDED">Awarded (AWARDED)</option>
              <option value="EVALUATION">Evaluation (EVALUATION)</option>
              <option value="CLOSED">Closed (CLOSED)</option>
            </select>
          </div>

          <div>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full py-2.5 px-3 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-brand-500 outline-none text-slate-700"
            >
              <option value="">All Categories</option>
              <option value="Roads & Highways">Roads & Highways</option>
              <option value="Water Resources">Water Resources & Irrigation</option>
            </select>
          </div>
        </div>

        {/* Active Public Projects Trackers */}
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h2 className="text-lg font-bold text-slate-900 flex items-center space-x-2">
              <Building2 className="w-5 h-5 text-brand-800" />
              <span>Public Infrastructure Projects in Progress</span>
            </h2>
            <span className="text-xs text-slate-500">
              {projects.length} project(s) actively tracked
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4">
            {projects.map((p) => (
              <div
                key={p.id}
                className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm hover:border-brand-500 transition-colors"
              >
                <div className="flex flex-col md:flex-row justify-between md:items-center gap-4 pb-4 border-b border-slate-100">
                  <div className="space-y-1">
                    <div className="flex items-center space-x-2">
                      <span className="font-mono text-xs font-bold text-brand-800 bg-brand-50 px-2 py-0.5 rounded">
                        {p.projectCode}
                      </span>
                      <StatusBadge status={p.status} />
                    </div>
                    <h3 className="text-lg font-bold text-slate-900">{p.title}</h3>
                    <p className="text-xs text-slate-500 line-clamp-1">{p.description}</p>
                  </div>

                  <div className="text-right">
                    <div className="text-xs text-slate-400 font-medium">Approved Contract Budget</div>
                    <div className="text-xl font-extrabold text-slate-900">
                      {p.totalBudgetFormatted}
                    </div>
                    <div className="text-[11px] text-emerald-600 font-semibold mt-0.5">
                      Disbursed: {p.disbursedAmountFormatted}
                    </div>
                  </div>
                </div>

                {/* Milestones Preview Bar */}
                <div className="pt-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <div className="flex items-center space-x-3 text-xs text-slate-600 flex-wrap gap-y-1">
                    <span className="flex items-center space-x-1">
                      <Layers className="w-3.5 h-3.5 text-slate-400" />
                      {(p.milestonesCount ?? p.milestones?.length ?? 0) > 0 ? (
                        <span>{p.milestonesCount ?? p.milestones.length} Configured Milestone(s)</span>
                      ) : (
                        <span className="text-amber-700 font-medium">Milestone schedule pending configuration</span>
                      )}
                    </span>
                    <span>•</span>
                    <span>Contractor: <strong className="text-slate-800">{p.contractor?.companyName || 'Assigned Contractor'}</strong></span>
                    {p.tender?.tenderNumber && (
                      <>
                        <span>•</span>
                        <span className="font-mono text-[11px] text-slate-500">Tender: {p.tender.tenderNumber}</span>
                      </>
                    )}
                  </div>

                  <Link
                    to={`/projects/${p.id}`}
                    className="inline-flex items-center space-x-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white shadow-sm transition-colors"
                  >
                    <span>View Project Transparency Dossier</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Public Tenders Listing Table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-100 flex justify-between items-center">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Public Tender Notice Board</h3>
              <p className="text-xs text-slate-500">Official gazette tenders anchored on Ethereum Sepolia</p>
            </div>
            <span className="text-xs font-medium text-slate-500">{tenders.length} Tender(s) Found</span>
          </div>

          {loading ? (
            <div className="py-12 flex justify-center items-center text-slate-400 text-xs space-x-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
              <span>Fetching live public records...</span>
            </div>
          ) : tenders.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-xs">
              No matching public tenders found for current filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="py-3 px-4">Tender Number</th>
                    <th className="py-3 px-4">Title &amp; Scope</th>
                    <th className="py-3 px-4">Department</th>
                    <th className="py-3 px-4">Approved Budget</th>
                    <th className="py-3 px-4">Contract Lifecycle</th>
                    <th className="py-3 px-4">Admin Verification</th>
                    <th className="py-3 px-4">Original Blockchain Record</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {tenders.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3.5 px-4 font-mono font-bold text-brand-800">
                        {t.tenderNumber}
                      </td>
                      <td className="py-3.5 px-4 max-w-xs">
                        <div className="font-semibold text-slate-900 line-clamp-1">{t.title}</div>
                        <div className="text-[11px] text-slate-400 line-clamp-1">{t.location}</div>
                        {t.publicWarning && (
                          <div className="mt-1.5 p-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-800 leading-snug">
                            {t.publicWarning}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600">{t.departmentName}</td>
                      <td className="py-3.5 px-4 font-bold text-slate-900">
                        {t.estimatedBudgetFormatted}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge status={t.status} />
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge status={t.verificationStatus || 'PENDING_REVIEW'} />
                        {(t.reviewReason || t.archiveReason) && t.isInvalidated && (
                          <div className="text-[10px] text-rose-700 mt-1 max-w-[180px] line-clamp-2">
                            {t.archiveReason || t.reviewReason}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <BlockchainTxBadge txHash={t.blockchainTxHash} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Citizen Grievance Modal */}
      <Modal
        isOpen={complaintModalOpen}
        onClose={() => setComplaintModalOpen(false)}
        title="File Public Grievance / Inundation Report"
        subtitle="Submit a complaint to the independent state auditing authority."
      >
        {grievanceSuccess ? (
          <div className="py-8 text-center space-y-2">
            <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
            <h4 className="font-bold text-slate-900 text-sm">Grievance Registered Successfully</h4>
            <p className="text-xs text-slate-500">
              Your inquiry has been submitted and assigned an audit inspection ticket.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmitComplaint} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Target Infrastructure Project</label>
              <select
                value={complaintProjectId}
                onChange={(e) => setComplaintProjectId(e.target.value)}
                className="w-full p-2.5 border border-slate-200 rounded-xl bg-slate-50 outline-none"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.projectCode} – {p.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Your Name</label>
                <input
                  type="text"
                  value={complaintCitizenName}
                  onChange={(e) => setComplaintCitizenName(e.target.value)}
                  placeholder="e.g. Aarav Patel"
                  required
                  className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Contact Email</label>
                <input
                  type="email"
                  value={complaintEmail}
                  onChange={(e) => setComplaintEmail(e.target.value)}
                  placeholder="name@domain.com"
                  required
                  className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Subject of Grievance</label>
              <input
                type="text"
                value={complaintSubject}
                onChange={(e) => setComplaintSubject(e.target.value)}
                placeholder="e.g. Sub-grade quality defect at chainage 2+100"
                required
                className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Description & Evidence Details</label>
              <textarea
                value={complaintDescription}
                onChange={(e) => setComplaintDescription(e.target.value)}
                rows={3}
                placeholder="Provide specific details regarding the observed deviation from sanctioned public tender specifications..."
                required
                className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
              ></textarea>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={submittingGrievance}
                className="w-full py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white shadow-sm disabled:opacity-50"
              >
                {submittingGrievance ? 'Submitting to Auditor...' : 'Submit Grievance for Audit Review'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
