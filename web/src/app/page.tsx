'use client';

import { useState, useRef, useEffect, useCallback, type FormEvent, type DragEvent } from 'react';

type SubmitState = 'idle' | 'submitting' | 'success' | 'error';

export default function Home() {
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [passcode, setPasscode] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [passcodeError, setPasscodeError] = useState('');
  const [shakePasscode, setShakePasscode] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [showAbout, setShowAbout] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cooldownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('pneuma-name');
      if (saved) setName(saved);
    } catch {}
  }, []);

  useEffect(() => {
    const ta = textareaRef.current;
    if (ta) {
      ta.style.height = 'auto';
      ta.style.height = Math.min(ta.scrollHeight, 224) + 'px';
    }
  }, [message]);

  useEffect(() => {
    return () => {
      if (cooldownRef.current) clearInterval(cooldownRef.current);
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  }, []);

  const startCooldown = useCallback((seconds: number) => {
    setCooldown(seconds);
    if (cooldownRef.current) clearInterval(cooldownRef.current);
    cooldownRef.current = setInterval(() => {
      setCooldown(prev => {
        if (prev <= 1) {
          if (cooldownRef.current) clearInterval(cooldownRef.current);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, []);

  const handleImageSelect = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) {
      setErrorMessage('only images are allowed');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setErrorMessage('image must be under 4MB');
      return;
    }
    setErrorMessage('');
    setImage(file);
    const reader = new FileReader();
    reader.onload = (e) => setImagePreview(e.target?.result as string);
    reader.readAsDataURL(file);
  }, []);

  const removeImage = useCallback(() => {
    setImage(null);
    setImagePreview(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, []);

  const handleDrop = useCallback((e: DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleImageSelect(file);
  }, [handleImageSelect]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setPasscodeError('');

    if (!message.trim() && !image) {
      setErrorMessage('write a message or add a photo');
      return;
    }

    if (!passcode.trim()) {
      setPasscodeError('passcode required');
      setShakePasscode(true);
      setTimeout(() => setShakePasscode(false), 300);
      return;
    }

    if (cooldown > 0) return;

    setSubmitState('submitting');

    try {
      const formData = new FormData();
      formData.append('name', name.trim() || 'anon');
      if (message.trim()) formData.append('message', message.trim());
      if (image) formData.append('image', image);
      formData.append('passcode', passcode);

      const res = await fetch('/api/print', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();

      if (res.status === 401) {
        setPasscodeError('wrong passcode');
        setShakePasscode(true);
        setTimeout(() => setShakePasscode(false), 300);
        setSubmitState('error');
        return;
      }

      if (res.status === 429) {
        startCooldown(data.retryAfter || 10);
        setSubmitState('idle');
        return;
      }

      if (!res.ok) {
        setErrorMessage(data.error || 'something went wrong');
        setSubmitState('error');
        return;
      }

      setSubmitState('success');

      if (data.status === 'queued') {
        showToast('saved — will print when the printer wakes up');
      } else {
        showToast('sent to the printer');
      }

      if (data.warning) showToast(data.warning);

      startCooldown(data.cooldownSeconds || 3);

      try {
        if (name.trim()) localStorage.setItem('pneuma-name', name.trim());
      } catch {}

      setMessage('');
      removeImage();
      setPasscode('');

      setTimeout(() => setSubmitState('idle'), 2000);
    } catch {
      showToast("can't reach the printer — try again in a minute");
      setSubmitState('error');
      setTimeout(() => setSubmitState('idle'), 2000);
    }
  };

  const isDisabled = submitState === 'submitting' || cooldown > 0;
  const charCount = message.length;
  const maxChars = 1500;

  return (
    <main className="relative min-h-screen flex items-center justify-center px-4 py-20 overflow-hidden">
      {/* Background image */}
      <div
        className="absolute inset-0 bg-cover bg-center pointer-events-none opacity-40"
        style={{ backgroundImage: 'url(/bg.png)' }}
      />

      {/* About link — top right */}
      <button
        onClick={() => setShowAbout(true)}
        className="fixed top-5 right-6 z-40 text-[13px] font-label text-[#1a2744] hover:text-primary transition-colors"
      >
        about
      </button>

      {/* About overlay */}
      {showAbout && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4" onClick={() => setShowAbout(false)}>
          <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
          <div
            className="relative bg-white/90 backdrop-blur-md max-w-[420px] w-full px-10 py-10 shadow-lg rounded-sm"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setShowAbout(false)}
              className="absolute top-4 right-5 text-[#1a2744]/40 hover:text-[#1a2744] text-[18px] transition-colors"
            >
              &times;
            </button>
            <h2 className="font-serif italic text-[32px] text-[#1a2744] leading-none">
              Pneuma
            </h2>
            <p className="text-[#1a2744]/60 text-[14px] italic font-serif mt-1.5">
              Greek: &#x3C0;&#x3BD;&#x3B5;&#x1FE6;&#x3BC;&#x3B1; &mdash; &ldquo;breath, spirit&rdquo;
            </p>
            <div className="mt-6 space-y-4 text-[#1a2744]/80 text-[15px] font-serif leading-relaxed">
              <p>
                An app that lets anyone send messages and photos to your thermal receipt printer from anywhere in the world. Someone visits your site, types a note, and a few seconds later a little receipt curls out of the printer wherever it lives.
              </p>
              <p>
                If the printer is offline, messages queue up and print automatically when it reconnects.
              </p>
            </div>
            <p className="mt-8 text-[#1a2744]/35 text-[13px] font-label">
              built by <a href="https://twitter.com/mhdempsey" target="_blank" rel="noopener noreferrer" className="hover:text-[#1a2744]/60 transition-colors">@mhdempsey</a> · <a href="https://gist.github.com/hzoo/8e778dfeabc90b7443235f463ebdb720" target="_blank" rel="noopener noreferrer" className="hover:text-[#1a2744]/60 transition-colors">inspired by</a> Henry Zoo
            </p>
            <p className="mt-2 text-[#1a2744]/35 text-[13px] font-label">
              <a href="https://github.com/mhdempsey/pneuma" target="_blank" rel="noopener noreferrer" className="hover:text-[#1a2744]/60 transition-colors">build your own pneuma</a>
            </p>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed top-6 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 bg-surface-high text-on-primary text-sm font-label shadow-lg animate-toast rounded">
          {toast}
        </div>
      )}

      {/* Card — frosted glass */}
      <div className="relative z-10 w-full max-w-[460px] animate-fade-in">
        <div className="bg-white/60 backdrop-blur-[20px] px-12 py-14 shadow-[0_4px_40px_rgba(44,90,138,0.08)] rounded-sm">

          {/* Title — centered */}
          <div className="mb-10 text-center">
            <h1 className="font-serif italic text-[56px] font-normal tracking-[-0.02em] text-primary leading-none">
              pneuma
            </h1>
            <img src="/receipt.png" alt="receipt" className="mx-auto mt-4 w-[80px] opacity-80" />
            <p className="text-parchment-dim text-[14px] italic font-serif mt-3">
              send a note to michael&apos;s printer
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-8">
            {/* Name */}
            <div>
              <label className="text-[12px] tracking-[0.05em] text-parchment-faint font-typewriter">name</label>
              <input
                type="text"
                placeholder="your name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={isDisabled}
                maxLength={50}
                aria-label="Your name"
                className="w-full bg-transparent border-b border-outline-variant focus:border-primary outline-none py-2.5 text-parchment placeholder:text-parchment-faint/40 transition-colors text-[16px] font-serif"
              />
            </div>

            {/* Message */}
            <div>
              <label className="text-[12px] tracking-[0.05em] text-parchment-faint font-typewriter">message</label>
              <textarea
                ref={textareaRef}
                placeholder="write something..."
                value={message}
                onChange={(e) => setMessage(e.target.value.slice(0, maxChars))}
                disabled={isDisabled}
                rows={1}
                aria-label="Your message"
                className="w-full bg-transparent border-b border-outline-variant focus:border-primary outline-none py-2.5 text-parchment placeholder:text-parchment-faint/40 transition-colors resize-none overflow-hidden text-[16px] font-serif"
              />
              {charCount > 0 && (
                <p className={`text-[11px] mt-1.5 tabular-nums font-label ${charCount > maxChars - 50 ? 'text-error' : 'text-parchment-faint/50'}`}>
                  {charCount}/{maxChars}
                </p>
              )}
            </div>

            {/* Photo */}
            <div>
              <label className="text-[12px] tracking-[0.05em] text-parchment-faint font-typewriter">photo</label>
              {imagePreview ? (
                <div className="relative inline-block mt-3">
                  <img
                    src={imagePreview}
                    alt="Upload preview"
                    className="w-[100px]"
                  />
                  <button
                    type="button"
                    onClick={removeImage}
                    className="absolute -top-2 -right-2 w-5 h-5 bg-parchment text-background text-[10px] flex items-center justify-center hover:bg-error hover:text-on-primary transition-colors"
                    aria-label="Remove image"
                  >
                    ✕
                  </button>
                </div>
              ) : (
                <div
                  onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={`mt-3 py-5 text-center cursor-pointer transition-all ${
                    isDragging
                      ? 'bg-primary-container/30'
                      : 'bg-surface-lowest/50 hover:bg-surface-low/50'
                  }`}
                >
                  <p className="text-parchment-faint/50 text-sm font-typewriter">drop a photo or tap to upload</p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleImageSelect(file);
                    }}
                    className="hidden"
                    aria-label="Upload a photo"
                  />
                </div>
              )}
            </div>

            {/* Passcode */}
            <div>
              <label className="text-[12px] tracking-[0.05em] text-parchment-faint font-typewriter">passcode</label>
              <input
                type="text"
                placeholder="enter passcode"
                value={passcode}
                onChange={(e) => { setPasscode(e.target.value); setPasscodeError(''); }}
                disabled={isDisabled}
                aria-label="Passcode"
                className={`w-full bg-transparent border-b border-outline-variant focus:border-primary outline-none py-2.5 text-parchment placeholder:text-parchment-faint/40 transition-colors text-[16px] font-serif ${
                  shakePasscode ? 'animate-shake' : ''
                }`}
              />
              {passcodeError && (
                <p className="text-error text-[12px] mt-1.5 font-label">{passcodeError}</p>
              )}
            </div>

            {/* Validation error */}
            {errorMessage && (
              <p className="text-error text-[13px] font-label">{errorMessage}</p>
            )}

            {/* Submit — solid */}
            <button
              type="submit"
              disabled={isDisabled}
              className={`w-full py-3.5 font-serif text-[18px] italic tracking-wide transition-all mt-4 rounded-sm ${
                submitState === 'success'
                  ? 'bg-success text-white'
                  : cooldown > 0
                    ? 'bg-parchment-faint/30 text-parchment-faint cursor-not-allowed'
                    : 'bg-primary text-white hover:bg-primary/85'
              } disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              {submitState === 'submitting'
                ? 'sending...'
                : submitState === 'success'
                  ? 'sent'
                  : cooldown > 0
                    ? `wait ${cooldown}s`
                    : 'send'}
            </button>
          </form>
        </div>

        {/* Footer */}
        <p className="text-center text-parchment-faint/50 text-[12px] mt-6 italic font-serif tracking-wide">
          pneuma
        </p>
      </div>
    </main>
  );
}
