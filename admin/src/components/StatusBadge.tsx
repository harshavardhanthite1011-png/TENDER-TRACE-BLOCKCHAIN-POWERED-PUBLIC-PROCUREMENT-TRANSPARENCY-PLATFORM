import React from 'react';

interface StatusBadgeProps {
  status: string;
  type?: 'tender' | 'milestone' | 'payment' | 'bid';
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status }) => {
  let badgeColor = 'bg-slate-100 text-slate-700 border-slate-200';
  let dotColor = 'bg-slate-500';

  switch (status) {
    case 'PUBLISHED':
    case 'IN_PROGRESS':
      badgeColor = 'bg-blue-50 text-blue-700 border-blue-200';
      dotColor = 'bg-blue-600';
      break;
    case 'AWARDED':
    case 'APPROVED':
    case 'INSPECTED_PASSED':
    case 'ACCEPTED':
    case 'VERIFIED':
    case 'ACTIVE':
      badgeColor = 'bg-emerald-50 text-emerald-700 border-emerald-200';
      dotColor = 'bg-emerald-600';
      break;
    case 'SETTLED':
      badgeColor = 'bg-teal-50 text-teal-800 border-teal-200 font-semibold';
      dotColor = 'bg-teal-600';
      break;
    case 'PARTIALLY_APPROVED':
      badgeColor = 'bg-indigo-50 text-indigo-700 border-indigo-200 font-semibold';
      dotColor = 'bg-indigo-600';
      break;
    case 'EVALUATION':
    case 'SUBMITTED':
    case 'REQUESTED':
    case 'SUBMITTED_COMMITMENT':
    case 'PENDING_REVIEW':
    case 'PENDING_VERIFICATION':
    case 'SUSPENDED':
      badgeColor = status === 'SUSPENDED'
        ? 'bg-orange-50 text-orange-700 border-orange-200 font-semibold'
        : 'bg-amber-50 text-amber-700 border-amber-200';
      dotColor = status === 'SUSPENDED' ? 'bg-orange-500' : 'bg-amber-500';
      break;
    case 'REJECTED':
    case 'INSPECTED_FAILED':
    case 'CANCELLED':
    case 'DISQUALIFIED':
      badgeColor = 'bg-rose-50 text-rose-700 border-rose-200';
      dotColor = 'bg-rose-600';
      break;
    case 'ARCHIVED':
      badgeColor = 'bg-slate-200 text-slate-700 border-slate-300 font-semibold';
      dotColor = 'bg-slate-600';
      break;
    case 'DRAFT':
    case 'PENDING':
    default:
      badgeColor = 'bg-slate-100 text-slate-700 border-slate-300';
      dotColor = 'bg-slate-400';
      break;
  }

  const formattedText = status === 'PENDING_REVIEW'
    ? 'PENDING VERIFICATION'
    : status.replace(/_/g, ' ');

  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${badgeColor}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full mr-1.5 ${dotColor}`}></span>
      {formattedText}
    </span>
  );
};
