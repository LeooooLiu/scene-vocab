/**
 * Audio player: prefers pre-generated neural MP3 clips with automatic Web Speech fallback.
 */
class AudioPlayer {
  constructor() {
    this.el = new Audio();
    this.el.preload = 'auto';
    this.el.playsInline = true;
    this.rate = 1.0;
    this.activeBtn = null;
    this.currentToken = 0;

    this.el.addEventListener('ended', () => this.clearPlaying());
    this.el.addEventListener('error', () => {
      // Handled inside play() catch fallback
    });
  }

  setRate(rate) {
    this.rate = rate;
    this.el.playbackRate = rate;
  }

  clearPlaying() {
    if (this.activeBtn) {
      this.activeBtn.classList.remove('playing');
      this.activeBtn = null;
    }
  }

  stop() {
    this.currentToken += 1;
    try {
      this.el.pause();
      this.el.currentTime = 0;
    } catch {
      // ignore
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.clearPlaying();
  }

  async play(url, fallbackText, btn = null) {
    this.stop();
    const token = this.currentToken;

    if (btn) {
      this.activeBtn = btn;
      btn.classList.add('playing');
    }

    if (url) {
      try {
        this.el.src = url;
        this.el.playbackRate = this.rate;
        await this.el.play();
        if (this.currentToken !== token) {
          this.el.pause();
        }
        return;
      } catch {
        if (this.currentToken !== token) return;
      }
    }

    // Automatic fallback to browser TTS when offline & uncached
    this.speakFallback(fallbackText, token);
  }

  speakFallback(text, token) {
    if (!text || !('speechSynthesis' in window)) {
      this.clearPlaying();
      return;
    }
    try {
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-US';
      utter.rate = this.rate;
      const voices = window.speechSynthesis.getVoices();
      const preferred =
        voices.find((v) => v.lang === 'en-US' && /Samantha|Alex|Google US|Natural/i.test(v.name)) ||
        voices.find((v) => v.lang.startsWith('en-US')) ||
        voices.find((v) => v.lang.startsWith('en'));
      if (preferred) utter.voice = preferred;
      utter.onend = () => {
        if (this.currentToken === token) this.clearPlaying();
      };
      utter.onerror = () => {
        if (this.currentToken === token) this.clearPlaying();
      };
      window.speechSynthesis.speak(utter);
    } catch {
      this.clearPlaying();
    }
  }
}

export const audioPlayer = new AudioPlayer();
