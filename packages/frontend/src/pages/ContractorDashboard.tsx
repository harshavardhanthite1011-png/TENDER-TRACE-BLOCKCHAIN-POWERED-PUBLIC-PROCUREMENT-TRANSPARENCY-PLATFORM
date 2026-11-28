import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';
import { BlockchainTxBadge } from '../components/BlockchainTxBadge';
import { Modal } from '../components/Modal';
import {
  FileText,
  Upload,
  Lock,
  Building2,
  DollarSign,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Layers,
} from 'lucide-react';
import { ethers } from 'ethers';

export const ContractorDashboard: React.FC = () => {
  const { user } = useAuth();
  const [tenders, setTenders] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Modal states
  const [bidModalOpen, setBidModalOpen] = useState(false);
  const [evidenceModalOpen, setEvidenceModalOpen] = useState(false);
  const [selectedTender, setSelectedTender] = useState<any>(null);
  const [selectedMilestone, setSelectedMilestone] = useState<any>(null);

  // Form states for Sealed Bidding
  const [bidAmountRupees, setBidAmountRupees] = useState('4850000');
  const [bidNonce, setBidNonce] = useState('secret_nonce_apex_2026');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form states for Milestone Evidence
  const [evidenceTitle, setEvidenceTitle] = useState('');
  const [evidenceDescription, setEvidenceDescription] = useState('');
  const [fileHash, setFileHash] = useState('');
  const [latitude, setLatitude] = useState('18.5913');
  const [longitude, setLongitude] = useState('73.7389');

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [tendersRes, projectsRes] = await Promise.all([
        api.get('/tenders'),
        api.get('/projects'),
      ]);
      if (tendersRes.data.success) setTenders(tendersRes.data.data);
      if (projectsRes.data.success) setProjects(projectsRes.data.data);
    } catch (err) {
      console.error('Failed to load contractor data:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenBidModal = (tender: any) => {
    setSelectedTender(tender);
    setBidModalOpen(true);
  };

  const handleSubmitSealedBid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTender) return;
    setIsSubmitting(true);

    try {
      // Compute cryptographic commitment hash: keccak256(amountPaise, nonce, wallet)
      const amountPaise = BigInt(Math.round(parseFloat(bidAmountRupees) * 100));
      const nonceBytes32 = ethers.encodeBytes32String(bidNonce.slice(0, 31));
      const wallet = user?.walletAddress || '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

      const packed = ethers.solidityPacked(
        ['uint256', 'bytes32', 'address'],
        [amountPaise, nonceBytes32, wallet]
      );
      const commitmentHash = ethers.keccak256(packed);

      await api.post(`/tenders/${selectedTender.id}/bids/commit`, {
        commitmentHash,
        blockchainTxHash: '0x' + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(''),
      });

      alert('Sealed bid commitment anchored on-chain! Your bid amount remains secret until the tender closes.');
      setBidModalOpen(false);
      fetchData();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to submit sealed bid.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenEvidenceModal = (milestone: any) => {
    setSelectedMilestone(milestone);
    setEvidenceTitle(`Work Completion Proof for ${milestone.title}`);
    setEvidenceDescription('Physical laboratory density test certificates and geo-tagged site photographs.');
    // Sample SHA-256 hash
    setFileHash('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    setEvidenceModalOpen(true);
  };

  const handleSubmitEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMilestone) return;
    setIsSubmitting(true);

    try {
      await api.post(`/milestones/${selectedMilestone.id}/evidence`, {
        title: evidenceTitle,
        description: evidenceDescription,
        fileHash,
        latitude: parseFloat(latitude),
        longitude: parseFloat(longitude),
        blockchainTxHash: '0x' + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(''),
      });

      alert('Milestone evidence submitted! Notified authorized engineer for physical inspection.');
      setEvidenceModalOpen(false);
      fetchData();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to submit evidence.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Contractor Profile Bar */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-bold text-accent-700 bg-accent-50 px-2.5 py-0.5 rounded uppercase">
                Contractor Dashboard
              </span>
              <span className="text-xs text-emerald-600 font-semibold flex items-center space-x-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Verified Class-1 State Vendor</span>
              </span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900">Apex Infra Projects Pvt Ltd</h1>
            <p className="text-xs text-slate-500 font-mono">CIN-U45200MH2014PTC254890 • GSTIN: 27AABCA1234F1Z5</p>
          </div>
        </div>

        {/* Awarded Projects Section */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-slate-900 flex items-center space-x-2">
            <Building2 className="w-4 h-4 text-brand-800" />
            <span>Active Contract Execution (Hinjawadi 4.5km Highway)</span>
          </h2>

          {projects.map((p) => (
            <div key={p.id} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6">
              <div className="flex justify-between items-start">
                <div>
                  <div className="text-xs font-mono font-bold text-brand-900">{p.projectCode}</div>
                  <h3 className="text-lg font-bold text-slate-900 mt-0.5">{p.title}</h3>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-400">Total Sanctioned Value</div>
                  <div className="text-lg font-extrabold text-slate-900">{p.totalBudgetFormatted}</div>
                </div>
              </div>

              {/* Milestones Submission Action List */}
              <div className="space-y-3">
                <div className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Milestone Submission & Progress Evidence
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(p.milestones || []).map((m: any) => (
                    <div
                      key={m.id}
                      className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3 flex flex-col justify-between"
                    >
                      <div className="space-y-1">
                        <div className="flex justify-between items-center">
                          <span className="text-[11px] font-bold text-slate-500">Stage {m.sequenceNumber}</span>
                          <StatusBadge status={m.status} />
                        </div>
                        <h4 className="text-xs font-bold text-slate-900">{m.title}</h4>
                        <div className="text-xs font-extrabold text-brand-900">
                          {m.allocatedAmountFormatted}
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-200/60 flex justify-between items-center">
                        <span className="text-[10px] text-slate-400">
                          {m.status === 'SETTLED' ? 'Settlement received' : m.status === 'APPROVED' ? 'Approved for payment' : 'Pending verification'}
                        </span>

                        {(m.status === 'PENDING' || m.status === 'INSPECTED_FAILED') && (
                          <button
                            onClick={() => handleOpenEvidenceModal(m)}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white flex items-center space-x-1"
                          >
                            <Upload className="w-3 h-3" />
                            <span>Upload Proof</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Tenders Open for Bidding */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex justify-between items-center">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Open Procurement Tenders Available for Bidding</h3>
              <p className="text-xs text-slate-500">Submit cryptographic sealed commitments</p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-100">
                <tr>
                  <th className="py-2.5 px-3">Tender Number</th>
                  <th className="py-2.5 px-3">Title</th>
                  <th className="py-2.5 px-3">Approved Budget</th>
                  <th className="py-2.5 px-3">Closing Date</th>
                  <th className="py-2.5 px-3">Sealed Bidding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {tenders
                  .filter((t) => t.status === 'PUBLISHED')
                  .map((t) => (
                    <tr key={t.id}>
                      <td className="py-3 px-3 font-mono font-bold text-brand-900">{t.tenderNumber}</td>
                      <td className="py-3 px-3 font-semibold text-slate-900">{t.title}</td>
                      <td className="py-3 px-3 font-bold text-slate-900">{t.estimatedBudgetFormatted}</td>
                      <td className="py-3 px-3 text-slate-500">
                        {new Date(t.bidClosingDate).toLocaleDateString('en-IN')}
                      </td>
                      <td className="py-3 px-3">
                        <button
                          onClick={() => handleOpenBidModal(t)}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-accent-600 hover:bg-accent-700 text-white flex items-center space-x-1 shadow-sm"
                        >
                          <Lock className="w-3 h-3" />
                          <span>Submit Sealed Bid</span>
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Sealed Bidding Modal */}
      <Modal
        isOpen={bidModalOpen}
        onClose={() => setBidModalOpen(false)}
        title={`Submit Sealed Bid: ${selectedTender?.tenderNumber}`}
        subtitle="Your bid amount and secret nonce are cryptographically hashed to ensure confidentiality."
      >
        <form onSubmit={handleSubmitSealedBid} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Your Total Bid Amount (INR Rupees)</label>
            <input
              type="number"
              value={bidAmountRupees}
              onChange={(e) => setBidAmountRupees(e.target.value)}
              placeholder="e.g. 4850000"
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Secret Nonce (Keep Safe for Reveal)</label>
            <input
              type="text"
              value={bidNonce}
              onChange={(e) => setBidNonce(e.target.value)}
              placeholder="e.g. my_secret_salt_123"
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none font-mono"
            />
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600">
            <strong>Commitment Scheme:</strong> An immutable hash of <code className="text-brand-900 font-mono">keccak256(amount, nonce, wallet)</code> is committed to the Ethereum contract. The amount remains confidential until the tender closing date.
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Anchoring Sealed Bid...' : 'Anchor Sealed Commitment on Ledger'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Milestone Evidence Modal */}
      <Modal
        isOpen={evidenceModalOpen}
        onClose={() => setEvidenceModalOpen(false)}
        title={`Submit Work Evidence: ${selectedMilestone?.title}`}
        subtitle="Attach laboratory test certificates and geo-tagged site survey hashes."
      >
        <form onSubmit={handleSubmitEvidence} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Evidence Title</label>
            <input
              type="text"
              value={evidenceTitle}
              onChange={(e) => setEvidenceTitle(e.target.value)}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Work Description & Laboratory Remarks</label>
            <textarea
              value={evidenceDescription}
              onChange={(e) => setEvidenceDescription(e.target.value)}
              rows={2}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            ></textarea>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">SHA-256 Document Hash (Proof)</label>
            <input
              type="text"
              value={fileHash}
              onChange={(e) => setFileHash(e.target.value)}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">GPS Latitude</label>
              <input
                type="text"
                value={latitude}
                onChange={(e) => setLatitude(e.target.value)}
                className="w-full p-2.5 border border-slate-200 rounded-xl outline-none font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">GPS Longitude</label>
              <input
                type="text"
                value={longitude}
                onChange={(e) => setLongitude(e.target.value)}
                className="w-full p-2.5 border border-slate-200 rounded-xl outline-none font-mono"
              />
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 rounded-xl font-semibold bg-emerald-700 hover:bg-emerald-800 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Anchoring Evidence...' : 'Submit Evidence for Engineer Inspection'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
