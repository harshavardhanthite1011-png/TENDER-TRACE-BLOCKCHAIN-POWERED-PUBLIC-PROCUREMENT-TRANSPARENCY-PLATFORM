import React from 'react';
import { CheckCircle2, Clock, AlertTriangle, XCircle } from 'lucide-react';

interface MilestoneTimelineProps {
  status: string;
  paymentStatus?: string | null;
  inspectionRemarks?: string | null;
  rejectionReason?: string | null;
  compact?: boolean;
}

const STEPS = [
  { key: 'PENDING', label: 'Not Started' },
  { key: 'SUBMITTED', label: 'Submitted' },
  { key: 'INSPECTED_PASSED', label: 'Inspected' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'PAYMENT_REQUESTED', label: 'Payment Requested' },
  { key: 'SETTLED', label: 'Payment Released' },
];

function resolveActiveStepIndex(status: string, paymentStatus?: string | null): number {
  if (status === 'SETTLED' || paymentStatus === 'SETTLED') return 5;
  if (paymentStatus && ['REQUESTED', 'PARTIALLY_APPROVED', 'APPROVED'].includes(paymentStatus)) {
    return 4;
  }
  switch (status) {
    case 'APPROVED':
      return 3;
    case 'INSPECTED_PASSED':
      return 2;
    case 'SUBMITTED':
      return 1;
    case 'INSPECTED_FAILED':
    case 'REJECTED':
      return 2;
    case 'PENDING':
    default:
      return 0;
  }
}

export const MilestoneTimeline: React.FC<MilestoneTimelineProps> = ({
  status,
  paymentStatus,
  inspectionRemarks,
  rejectionReason,
  compact = false,
}) => {
  const isRejected = status === 'INSPECTED_FAILED' || status === 'REJECTED';
  const activeIdx = resolveActiveStepIndex(status, paymentStatus);

  return (
    <div className="space-y-2">
      <div className={`grid grid-cols-3 sm:grid-cols-6 gap-1.5 ${compact ? 'text-[10px]' : 'text-[11px]'}`}>
        {STEPS.map((step, idx) => {
          const isFailureNode = isRejected && idx === 2;
          const isCompleted = !isFailureNode && idx <= activeIdx && !(status === 'PENDING' && idx === 0 && !paymentStatus);
          const isCurrent = idx === activeIdx;

          return (
            <div
              key={step.key}
              className={`px-2 py-1.5 rounded-lg border flex items-center space-x-1 transition-colors ${
                isFailureNode
                  ? 'bg-rose-50 border-rose-300 text-rose-800 font-semibold'
                  : isCompleted
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold'
                  : isCurrent
                  ? 'bg-amber-50 border-amber-200 text-amber-800 font-semibold'
                  : 'bg-slate-50 border-slate-200 text-slate-400'
              }`}
            >
              {isFailureNode ? (
                <XCircle className="w-3 h-3 text-rose-600 flex-shrink-0" />
              ) : isCompleted ? (
                <CheckCircle2 className="w-3 h-3 text-emerald-600 flex-shrink-0" />
              ) : (
                <Clock className="w-3 h-3 flex-shrink-0" />
              )}
              <span className="truncate">{isFailureNode ? (status === 'REJECTED' ? 'Rejected' : 'Failed Check') : step.label}</span>
            </div>
          );
        })}
      </div>

      {(isRejected || inspectionRemarks || rejectionReason) && (rejectionReason || inspectionRemarks) && (
        <div
          className={`px-3 py-2 rounded-xl border text-[11px] flex items-start space-x-2 ${
            isRejected
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          <AlertTriangle className={`w-3.5 h-3.5 mt-0.5 flex-shrink-0 ${isRejected ? 'text-rose-600' : 'text-slate-500'}`} />
          <div>
            <span className="font-semibold">
              {status === 'REJECTED'
                ? 'Rejection Reason: '
                : status === 'INSPECTED_FAILED'
                ? 'Inspection Failed: '
                : 'Inspection Notes: '}
            </span>
            <span>{rejectionReason || inspectionRemarks}</span>
          </div>
        </div>
      )}
    </div>
  );
};
