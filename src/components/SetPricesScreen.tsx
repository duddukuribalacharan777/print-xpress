import React, { useState } from 'react';
import { usePrint } from '../context/PrintContext';
import { DetailedSheetRates } from '../types/print';

export const SetPricesScreen: React.FC = () => {
  const { pricingConfig, updatePricing, setCurrentView } = usePrint();

  const [rates, setRates] = useState<DetailedSheetRates>(() => {
    return pricingConfig.sheetRates || {
      enableA4: true,
      enableA3: true,
      enableColor: true,
      enableDuplex: true,
      a4_bw_single: 2,
      a4_bw_double: 1.5,
      a4_color_single: 10,
      a4_color_double: 8,
      a3_bw_single: 5,
      a3_bw_double: 4,
      a3_color_single: 15,
      a3_color_double: 12,
    };
  });

  const handleToggle = (key: 'enableA4' | 'enableA3' | 'enableColor' | 'enableDuplex') => {
    setRates((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleRateChange = (key: keyof DetailedSheetRates, value: string) => {
    const num = parseFloat(value);
    setRates((prev) => ({
      ...prev,
      [key]: isNaN(num) ? 0 : num,
    }));
  };

  const handleSaveAndContinue = (e: React.FormEvent) => {
    e.preventDefault();
    updatePricing({
      ...pricingConfig,
      baseBwRate: rates.a4_bw_single,
      baseColorRate: rates.a4_color_single,
      sheetRates: rates,
    });
    setCurrentView('counter_qr');
  };

  return (
    <div className="min-h-screen bg-slate-50/60 py-8 px-4 sm:px-6 lg:px-8 no-print flex justify-center">
      <div className="max-w-md w-full bg-white rounded-3xl p-6 sm:p-8 shadow-sm border border-slate-200 space-y-6">
        {/* Header */}
        <div className="space-y-2">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 font-display tracking-tight">
            Set your prices
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
            Price per sheet of paper (double-sided = 2 pages per sheet). Students see the total before they send — always worked out from these rates.
          </p>
        </div>

        {/* 4 Feature Toggles */}
        <div className="grid grid-cols-2 gap-3">
          {/* A4 Paper */}
          <div className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-200 rounded-2xl">
            <span className="text-xs font-semibold text-slate-800">A4 paper</span>
            <button
              type="button"
              onClick={() => handleToggle('enableA4')}
              className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer ${
                rates.enableA4 ? 'bg-slate-900' : 'bg-slate-300'
              }`}
            >
              <span
                className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-transform ${
                  rates.enableA4 ? 'right-0.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          {/* A3 Paper */}
          <div className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-200 rounded-2xl">
            <span className="text-xs font-semibold text-slate-800">A3 paper</span>
            <button
              type="button"
              onClick={() => handleToggle('enableA3')}
              className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer ${
                rates.enableA3 ? 'bg-slate-900' : 'bg-slate-300'
              }`}
            >
              <span
                className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-transform ${
                  rates.enableA3 ? 'right-0.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          {/* Colour */}
          <div className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-200 rounded-2xl">
            <span className="text-xs font-semibold text-slate-800">Colour</span>
            <button
              type="button"
              onClick={() => handleToggle('enableColor')}
              className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer ${
                rates.enableColor ? 'bg-slate-900' : 'bg-slate-300'
              }`}
            >
              <span
                className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-transform ${
                  rates.enableColor ? 'right-0.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          {/* Double-sided */}
          <div className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-200 rounded-2xl">
            <span className="text-xs font-semibold text-slate-800">Double-sided</span>
            <button
              type="button"
              onClick={() => handleToggle('enableDuplex')}
              className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer ${
                rates.enableDuplex ? 'bg-slate-900' : 'bg-slate-300'
              }`}
            >
              <span
                className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-transform ${
                  rates.enableDuplex ? 'right-0.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Rates Input List */}
        <form onSubmit={handleSaveAndContinue} className="space-y-4">
          <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden bg-white shadow-xs">
            {/* A4 Rates */}
            {rates.enableA4 && (
              <>
                <div className="flex items-center justify-between p-3.5 hover:bg-slate-50/50">
                  <span className="text-xs font-semibold text-slate-800">A4 · B&W Single</span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-slate-400 font-mono">₹</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={rates.a4_bw_single}
                      onChange={(e) => handleRateChange('a4_bw_single', e.target.value)}
                      className="w-20 px-3 py-1.5 text-center font-mono font-bold text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-hidden focus:border-slate-800"
                    />
                  </div>
                </div>

                {rates.enableDuplex && (
                  <div className="flex items-center justify-between p-3.5 hover:bg-slate-50/50">
                    <span className="text-xs font-semibold text-slate-800">A4 · B&W Double</span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-slate-400 font-mono">₹</span>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={rates.a4_bw_double}
                        onChange={(e) => handleRateChange('a4_bw_double', e.target.value)}
                        className="w-20 px-3 py-1.5 text-center font-mono font-bold text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-hidden focus:border-slate-800"
                      />
                    </div>
                  </div>
                )}

                {rates.enableColor && (
                  <>
                    <div className="flex items-center justify-between p-3.5 hover:bg-slate-50/50">
                      <span className="text-xs font-semibold text-slate-800">A4 · Color Single</span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-slate-400 font-mono">₹</span>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          value={rates.a4_color_single}
                          onChange={(e) => handleRateChange('a4_color_single', e.target.value)}
                          className="w-20 px-3 py-1.5 text-center font-mono font-bold text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-hidden focus:border-slate-800"
                        />
                      </div>
                    </div>

                    {rates.enableDuplex && (
                      <div className="flex items-center justify-between p-3.5 hover:bg-slate-50/50">
                        <span className="text-xs font-semibold text-slate-800">A4 · Color Double</span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-slate-400 font-mono">₹</span>
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={rates.a4_color_double}
                            onChange={(e) => handleRateChange('a4_color_double', e.target.value)}
                            className="w-20 px-3 py-1.5 text-center font-mono font-bold text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-hidden focus:border-slate-800"
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}
              </>
            )}

            {/* A3 Rates */}
            {rates.enableA3 && (
              <>
                <div className="flex items-center justify-between p-3.5 hover:bg-slate-50/50">
                  <span className="text-xs font-semibold text-slate-800">A3 · B&W Single</span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-slate-400 font-mono">₹</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={rates.a3_bw_single}
                      onChange={(e) => handleRateChange('a3_bw_single', e.target.value)}
                      className="w-20 px-3 py-1.5 text-center font-mono font-bold text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-hidden focus:border-slate-800"
                    />
                  </div>
                </div>

                {rates.enableDuplex && (
                  <div className="flex items-center justify-between p-3.5 hover:bg-slate-50/50">
                    <span className="text-xs font-semibold text-slate-800">A3 · B&W Double</span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-slate-400 font-mono">₹</span>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={rates.a3_bw_double}
                        onChange={(e) => handleRateChange('a3_bw_double', e.target.value)}
                        className="w-20 px-3 py-1.5 text-center font-mono font-bold text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-hidden focus:border-slate-800"
                      />
                    </div>
                  </div>
                )}

                {rates.enableColor && (
                  <>
                    <div className="flex items-center justify-between p-3.5 hover:bg-slate-50/50">
                      <span className="text-xs font-semibold text-slate-800">A3 · Color Single</span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-slate-400 font-mono">₹</span>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          value={rates.a3_color_single}
                          onChange={(e) => handleRateChange('a3_color_single', e.target.value)}
                          className="w-20 px-3 py-1.5 text-center font-mono font-bold text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-hidden focus:border-slate-800"
                        />
                      </div>
                    </div>

                    {rates.enableDuplex && (
                      <div className="flex items-center justify-between p-3.5 hover:bg-slate-50/50">
                        <span className="text-xs font-semibold text-slate-800">A3 · Color Double</span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-slate-400 font-mono">₹</span>
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={rates.a3_color_double}
                            onChange={(e) => handleRateChange('a3_color_double', e.target.value)}
                            className="w-20 px-3 py-1.5 text-center font-mono font-bold text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-hidden focus:border-slate-800"
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-3 pt-3">
            <button
              type="button"
              onClick={() => setCurrentView('kiosk_landing')}
              className="py-3 px-5 rounded-xl border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
            >
              Back
            </button>
            <button
              type="submit"
              className="flex-1 py-3 px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all shadow-md cursor-pointer text-center"
            >
              Save prices & continue
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
