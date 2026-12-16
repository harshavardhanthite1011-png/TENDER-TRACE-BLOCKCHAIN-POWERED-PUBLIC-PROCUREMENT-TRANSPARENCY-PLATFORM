import React, { useState } from 'react';
import { api } from '../api/client';
import { ShieldCheck, ExternalLink, Loader2, CheckCircle2, AlertTriangle, Info } from 'lucide-react';
import { truncateHash } from '@tendertrace/shared';

interface BlockchainTxBadgeProps {
  txHash?: string | null;
  label?: string;
  isSimulated?: boolean;
}

export const BlockchainTxBadge: React.FC<BlockchainTxBadgeProps> = ({ txHash, label = 'Verify on-chain', isSimulated = false }) => {
  const [isVerifying, setIsVerifying] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [verificationResult, setVerificationResult] = useState<any>(null);

  if (!txHash) {
    if (isSimulated) {
      return (
        <span
          title={label}
          className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200"
        >
          <Info className="w-3 h-3 text-amber-500" />
          <span>Simulated</span>
        </span>
      );
    }
    return <span className="text-xs text-slate-400 italic">Pending anchor</span>;
  }

  const handleVerify = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsVerifying(true);
    setModalOpen(true);

    try {
      const res = await api.get(`/public/verify-transaction/${txHash}`);
      setVerificationResult(res.data.data);
    } catch (err: any) {
      setVerificationResult({
        txHash,
        status: 'NOT_FOUND',
        isValid: false,
        error: err.response?.data?.error || 'Unable to connect to verification service.',
      });
    } finally {
      setIsVerifying(false);
    }
  };

  const isConfirmed = verificationResult?.isValid === true && verificationResult?.status === 'CONFIRMED';
  const isSimulatedTx = verificationResult?.isSimulated || isSimulated || verificationResult?.status === 'SIMULATED';

  return (
    <>
      <button
        onClick={handleVerify}
        className={`inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-md text-xs font-mono font-medium border transition-colors ${
          isSimulated
            ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
            : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
        }`}
        title={isSimulated ? 'Simulated transaction voucher' : 'Verify cryptographic ledger receipt'}
      >
        <ShieldCheck className={`w-3.5 h-3.5 ${isSimulated ? 'text-amber-600' : 'text-accent-600'}`} />
        <span>{truncateHash(txHash)}</span>
        {isSimulated && <span className="text-[9px] bg-amber-200/60 px-1 py-0.2 rounded font-sans uppercase">Demo</span>}
      </button>

      {/* Verification Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center space-x-2 text-slate-900 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <span>Blockchain Verification Record</span>
              </div>
              <button
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 text-sm font-bold p-1 rounded-lg transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="py-4 space-y-3 text-xs">
              {isVerifying ? (
                <div className="py-8 flex flex-col items-center justify-center text-slate-500 space-y-2">
                  <Loader2 className="w-6 h-6 animate-spin text-brand-600" />
                  <span>Querying Ethereum RPC ledger for receipt...</span>
                </div>
              ) : (
                <>
                  {isConfirmed ? (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900">
                      <div className="font-semibold text-emerald-800">Status: Verified & Confirmed On-Chain</div>
                      <div className="text-[11px] text-emerald-700 mt-0.5">
                        This transaction receipt was confirmed on the immutable Ethereum ledger.
                      </div>
                    </div>
                  ) : isSimulatedTx ? (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900">
                      <div className="font-semibold text-amber-800 flex items-center space-x-1.5">
                        <Info className="w-4 h-4 text-amber-600" />
                        <span>Status: Simulated / Local Demo Mode</span>
                      </div>
                      <div className="text-[11px] text-amber-700 mt-0.5">
                        This action was executed in demonstration mode. It represents a valid local audit trail but has not been broadcast to the public Ethereum Sepolia network.
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-900">
                      <div className="font-semibold text-rose-800 flex items-center space-x-1.5">
                        <AlertTriangle className="w-4 h-4 text-rose-600" />
                        <span>Status: Unconfirmed on RPC</span>
                      </div>
                      <div className="text-[11px] text-rose-700 mt-0.5">
                        {verificationResult?.error || 'No transaction receipt found on the configured Ethereum RPC provider.'}
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="text-slate-500 font-medium">Transaction Hash</label>
                    <div className="font-mono text-[11px] text-slate-800 break-all p-2 bg-slate-50 rounded-lg border border-slate-200 mt-1">
                      {txHash}
                    </div>
                  </div>

                  {isConfirmed && (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                        <div className="text-slate-500 font-medium">Block Number</div>
                        <div className="font-bold text-slate-800 mt-0.5">
                          #{verificationResult?.blockNumber}
                        </div>
                      </div>
                      <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                        <div className="text-slate-500 font-medium">Gas Consumption</div>
                        <div className="font-bold text-slate-800 mt-0.5">
                          {verificationResult?.gasUsed}
                        </div>
                      </div>
                    </div>
                  )}

                  {isConfirmed && verificationResult?.explorerUrl && (
                    <div className="pt-2">
                      <a
                        href={verificationResult.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="w-full inline-flex items-center justify-center space-x-1.5 py-2 px-4 rounded-xl text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white transition-colors shadow-sm"
                      >
                        <span>Open on Sepolia Etherscan</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
