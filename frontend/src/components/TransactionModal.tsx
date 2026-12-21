import React from 'react';
import { Loader2, CheckCircle2, AlertCircle, AlertTriangle, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';

export type TxStepStatus =
  | 'IDLE'
  | 'AWAITING_WALLET_APPROVAL'
  | 'SUBMITTED'
  | 'CONFIRMED_ON_CHAIN_SYNC_PENDING'
  | 'CONFIRMED'
  | 'FAILED';

interface TransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  status: TxStepStatus;
  title?: string;
  txHash?: string | null;
  blockNumber?: number | null;
  gasUsed?: string | null;
  errorMessage?: string | null;
  isSepolia?: boolean;
  onRetrySync?: () => void;
  retryingSync?: boolean;
}

export const TransactionModal: React.FC<TransactionModalProps> = ({
  isOpen,
  onClose,
  status,
  title = 'Blockchain Transaction Execution',
  txHash,
  blockNumber,
  gasUsed,
  errorMessage,
  isSepolia = true,
  onRetrySync,
  retryingSync = false,
}) => {
  if (!isOpen) return null;

  const isPending = status === 'AWAITING_WALLET_APPROVAL' || status === 'SUBMITTED' || retryingSync;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-fade-in">
      <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center space-x-2 text-slate-900 font-bold text-sm">
            <ShieldCheck className="w-5 h-5 text-accent-600" />
            <span>{title}</span>
          </div>
          {!isPending && (
            <button
              onClick={onClose}
              className="text-slate-400 hover:text-slate-600 text-sm font-bold p-1 rounded-lg transition-colors"
            >
              ✕
            </button>
          )}
        </div>

        <div className="py-6 text-center">
          {status === 'AWAITING_WALLET_APPROVAL' && (
            <div className="space-y-4">
              <div className="w-14 h-14 bg-amber-50 rounded-full flex items-center justify-center mx-auto text-amber-600">
                <Loader2 className="w-7 h-7 animate-spin" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Waiting for MetaMask Signature</h3>
                <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                  Please review and approve the transaction in your connected MetaMask extension.
                </p>
              </div>
            </div>
          )}

          {status === 'SUBMITTED' && (
            <div className="space-y-4">
              <div className="w-14 h-14 bg-brand-50 rounded-full flex items-center justify-center mx-auto text-brand-600">
                <Loader2 className="w-7 h-7 animate-spin" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Transaction Submitted to Ethereum</h3>
                <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                  Broadcasting to network node. Waiting for consensus block confirmation...
                </p>
              </div>
              {txHash && (
                <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200 text-left">
                  <div className="text-[10px] text-slate-400 font-medium">Tx Hash</div>
                  <div className="font-mono text-xs text-slate-800 break-all">{txHash}</div>
                </div>
              )}
            </div>
          )}

          {status === 'CONFIRMED_ON_CHAIN_SYNC_PENDING' && (
            <div className="space-y-4">
              <div className="w-14 h-14 bg-amber-50 rounded-full flex items-center justify-center mx-auto text-amber-600">
                <AlertTriangle className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-base font-bold text-amber-900">Confirmed on Sepolia — Database Sync Pending</h3>
                <p className="text-xs text-amber-800 mt-1 max-w-sm mx-auto">
                  Your Ethereum Sepolia transaction succeeded and is confirmed on-chain. Do not submit it again in MetaMask—retry backend database synchronization below.
                </p>
              </div>

              {errorMessage && (
                <div className="bg-amber-50/80 p-3 rounded-xl border border-amber-200 text-left text-xs text-amber-900">
                  <div className="font-semibold text-[11px] uppercase tracking-wide text-amber-700 mb-0.5">
                    Backend Synchronization Detail
                  </div>
                  {errorMessage}
                </div>
              )}

              {txHash && (
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-left space-y-2">
                  <div>
                    <div className="text-[10px] text-slate-400 font-medium">Confirmed Tx Hash</div>
                    <div className="font-mono text-xs text-slate-800 break-all">{txHash}</div>
                  </div>
                  {(blockNumber || gasUsed) && (
                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-200 text-[11px]">
                      {blockNumber && (
                        <div>
                          <span className="text-slate-400">Block:</span> <strong className="text-slate-800">#{blockNumber}</strong>
                        </div>
                      )}
                      {gasUsed && (
                        <div>
                          <span className="text-slate-400">Gas Used:</span> <strong className="text-slate-800">{gasUsed}</strong>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {onRetrySync && (
                <button
                  type="button"
                  onClick={onRetrySync}
                  disabled={retryingSync}
                  className="w-full inline-flex items-center justify-center space-x-2 py-2.5 px-4 rounded-xl text-xs font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white transition-colors shadow-sm"
                >
                  {retryingSync ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Synchronizing with Backend...</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Database Synchronization</span>
                    </>
                  )}
                </button>
              )}

              {txHash && isSepolia && (
                <a
                  href={`https://sepolia.etherscan.io/tx/${txHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full inline-flex items-center justify-center space-x-1.5 py-2.5 px-4 rounded-xl text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white transition-colors shadow-sm"
                >
                  <span>View on Sepolia Etherscan</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          {status === 'CONFIRMED' && (
            <div className="space-y-4">
              <div className="w-14 h-14 bg-emerald-50 rounded-full flex items-center justify-center mx-auto text-emerald-600">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-base font-bold text-emerald-900">Fully Completed: Blockchain &amp; Database Synchronized</h3>
                <p className="text-xs text-emerald-700 mt-1">
                  Confirmed on Sepolia and verified in PostgreSQL.
                </p>
              </div>

              {txHash && (
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-left space-y-2">
                  <div>
                    <div className="text-[10px] text-slate-400 font-medium">Confirmed Tx Hash</div>
                    <div className="font-mono text-xs text-slate-800 break-all">{txHash}</div>
                  </div>
                  {(blockNumber || gasUsed) && (
                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-200 text-[11px]">
                      {blockNumber && (
                        <div>
                          <span className="text-slate-400">Block:</span> <strong className="text-slate-800">#{blockNumber}</strong>
                        </div>
                      )}
                      {gasUsed && (
                        <div>
                          <span className="text-slate-400">Gas Used:</span> <strong className="text-slate-800">{gasUsed}</strong>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {txHash && isSepolia && (
                <a
                  href={`https://sepolia.etherscan.io/tx/${txHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full inline-flex items-center justify-center space-x-1.5 py-2.5 px-4 rounded-xl text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white transition-colors shadow-sm"
                >
                  <span>View on Sepolia Etherscan</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          {status === 'FAILED' && (
            <div className="space-y-4">
              <div className="w-14 h-14 bg-rose-50 rounded-full flex items-center justify-center mx-auto text-rose-600">
                <AlertCircle className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-base font-bold text-rose-900">Transaction Execution Failed</h3>
                <p className="text-xs text-rose-700 mt-1 max-w-sm mx-auto">
                  {errorMessage || 'The on-chain transaction was rejected or reverted.'}
                </p>
              </div>
            </div>
          )}
        </div>

        {!isPending && (
          <div className="pt-2">
            <button
              onClick={onClose}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 transition-colors"
            >
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
