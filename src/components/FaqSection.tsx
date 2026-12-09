import React, { useState } from 'react';
import { ChevronDown, HelpCircle } from 'lucide-react';

interface FaqItem {
  question: string;
  answer: string;
}

const FAQ_LIST: FaqItem[] = [
  {
    question: 'How do I print using the QR code on my phone?',
    answer: 'Simply point your smartphone camera (iPhone Camera or Android Google Lens) at the QR code displayed on the kiosk screen or print station. A web link opens automatically where you can select your document, configure print options, and pay securely. No app installation or registration is needed.',
  },
  {
    question: 'What file formats are supported?',
    answer: 'PrintXpress supports PDF documents, Microsoft Word (.docx and .doc), plain text files (.txt), and high-resolution images (PNG, JPG, JPEG). PDFs are recommended for exact 100% margin fidelity.',
  },
  {
    question: 'How does payment work with UPI and Cash?',
    answer: 'During checkout, PrintXpress displays a dynamic UPI QR code with your exact bill amount in ₹. You can scan it with any UPI app including Google Pay, PhonePe, Paytm, or BHIM. Alternatively, you can select "Pay at Counter" and pay cash directly to the shopkeeper upon collection.',
  },
  {
    question: 'What happens when my job QR code is scanned at the counter?',
    answer: 'When the counter staff or kiosk camera scans your job QR code, it instantly opens the Direct Document Preview interface. This shows payment confirmation, multi-page document layout, and immediately releases physical paper printing for collection.',
  },
  {
    question: 'Are my uploaded files and private documents secure?',
    answer: 'Yes, completely. PrintXpress operates on a zero-permanent-retention policy. Documents are transmitted through 256-bit encrypted channels directly to the print spooler buffer. Once the physical sheets are printed and confirmed, the document is immediately purged from system memory.',
  },
  {
    question: 'Can I print specific pages or double-sided (duplex)?',
    answer: 'Yes! You can specify any custom page range (e.g. 1-4, 7, 10-12) and choose double-sided printing. Duplex printing saves paper and automatically qualifies for a 15% discount on total page costs.',
  },
];

export const FaqSection: React.FC = () => {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  const toggleIndex = (idx: number) => {
    setOpenIndex(openIndex === idx ? null : idx);
  };

  return (
    <section id="faqs" className="scroll-mt-20 py-16 bg-slate-50 border-b border-slate-200">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center mb-12">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-50 border border-blue-200 rounded-full text-xs font-semibold text-blue-700 mb-3">
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Got Questions?</span>
          </div>
          <h2 className="text-3xl font-extrabold tracking-tight text-slate-950 font-display">
            Frequently Asked Questions
          </h2>
          <p className="text-sm text-slate-500 mt-2">
            Everything you need to know about contactless printing at PrintXpress.
          </p>
        </div>

        <div className="space-y-3">
          {FAQ_LIST.map((item, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div
                key={idx}
                className="bg-white rounded-2xl border border-slate-200 overflow-hidden transition-colors"
              >
                <button
                  type="button"
                  onClick={() => toggleIndex(idx)}
                  className="w-full p-5 text-left flex items-center justify-between gap-4 font-semibold text-sm text-slate-900 hover:text-blue-600 transition-colors cursor-pointer"
                >
                  <span className="font-display">{item.question}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                      isOpen ? 'rotate-180 text-blue-600' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-5 pb-5 text-xs text-slate-600 leading-relaxed border-t border-slate-100 pt-3">
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
