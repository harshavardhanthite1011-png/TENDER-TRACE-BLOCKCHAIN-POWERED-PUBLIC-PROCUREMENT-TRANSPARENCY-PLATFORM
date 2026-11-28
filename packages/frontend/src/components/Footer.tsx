import React from 'react';
import { ShieldCheck, ExternalLink, HeartHandshake } from 'lucide-react';

export const Footer: React.FC = () => {
  return (
    <footer className="bg-slate-900 border-t border-slate-800 text-slate-400 text-xs mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
          {/* Brand Col */}
          <div className="space-y-3">
            <div className="flex items-center space-x-2 text-white font-bold text-base">
              <div className="w-7 h-7 rounded-lg bg-brand-700 flex items-center justify-center">
                <ShieldCheck className="w-4 h-4 text-white" />
              </div>
              <span>TenderTrace</span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              Every Tender. Every Milestone. Every Rupee. Traceable. Open public procurement integrity infrastructure.
            </p>
            <div className="text-[11px] text-emerald-400 font-medium">
              Sepolia Testnet Contract Verified
            </div>
          </div>

          {/* Quick Links */}
          <div>
            <h4 className="text-white font-semibold mb-3 text-xs uppercase tracking-wider">
              Transparency
            </h4>
            <ul className="space-y-2">
              <li><a href="/transparency" className="hover:text-white transition-colors">Public Tender Search</a></li>
              <li><a href="/transparency" className="hover:text-white transition-colors">Infrastructure Projects</a></li>
              <li><a href="/transparency" className="hover:text-white transition-colors">Grievance Portal</a></li>
              <li><a href="/transparency" className="hover:text-white transition-colors">Settlement Proofs</a></li>
            </ul>
          </div>

          {/* Governance & Compliance */}
          <div>
            <h4 className="text-white font-semibold mb-3 text-xs uppercase tracking-wider">
              Governance
            </h4>
            <ul className="space-y-2">
              <li><span className="text-slate-400">MoRTH Construction Guidelines</span></li>
              <li><span className="text-slate-400">CAG Audit Standard Conformance</span></li>
              <li><span className="text-slate-400">Treasury NEFT/RTGS Integration</span></li>
              <li><span className="text-slate-400">OpenZeppelin Smart Contracts</span></li>
            </ul>
          </div>

          {/* Technical Anchor */}
          <div>
            <h4 className="text-white font-semibold mb-3 text-xs uppercase tracking-wider">
              Cryptographic Truth
            </h4>
            <p className="text-slate-400 text-[11px] leading-relaxed mb-2">
              Milestone evidence and financial settlement receipts are hashed using SHA-256 and anchored to the Ethereum ledger.
            </p>
            <a
              href="https://sepolia.etherscan.io"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center space-x-1 text-accent-400 hover:text-accent-300 font-medium"
            >
              <span>Sepolia Etherscan</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        <div className="mt-8 pt-6 border-t border-slate-800 flex flex-col sm:flex-row justify-between items-center text-slate-400 text-[11px]">
          <div>
            © 2026 TenderTrace Public Accountability Initiative. Designed for transparent governance.
          </div>
          <div className="mt-2 sm:mt-0 flex items-center space-x-1">
            <span>Built with precision for citizens, engineers & auditors</span>
            <HeartHandshake className="w-3.5 h-3.5 text-accent-400" />
          </div>
        </div>
      </div>
    </footer>
  );
};
