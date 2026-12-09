import React from 'react';
import { usePrint } from '../context/PrintContext';
import { Printer } from 'lucide-react';

export const Footer: React.FC = () => {
  const { currentView } = usePrint();

  if (currentView === 'upload_config') {
    return null;
  }

  return (
    <footer className="bg-white border-t border-slate-200 py-4 no-print text-xs text-slate-400">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between">
        <div className="flex items-center gap-2 text-slate-700 font-semibold font-display">
          <div className="w-5 h-5 rounded bg-blue-600 text-white flex items-center justify-center">
            <Printer className="w-3 h-3" />
          </div>
          <span>PrintXpress</span>
        </div>
        <span>Smart Queue & Auto-Printer Bridge for Print Shops</span>
      </div>
    </footer>
  );
};
