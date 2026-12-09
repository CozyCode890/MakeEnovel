/*
 * mediasession.js: điều khiển phát trên màn hình khoá và thông báo của trình duyệt (Media Session API).
 *
 * Khi nghe bằng Firefox/Chrome trên điện thoại (không có app Nghe Truyện), màn hình khoá và thông báo
 * hiện tên chương, "Dòng x/y · tên truyện" và ảnh bìa, với nút Phát/Dừng, Chương trước, Chương sau
 * (không có thanh tua). Chuyển chương đi qua WN.go() để chuyển liền mạch và phát tiếp khi tắt màn hình.
 */
WN.define('mediasession', function (WN) {
  // Trong app Nghe Truyện thì app tự làm màn hình khoá và thông báo.
  if (WN.app) return {};
  var ms = typeof navigator !== 'undefined' && navigator.mediaSession;
  if (!ms || typeof window.MediaMetadata !== 'function') return {};

  var audio = WN.audio();
  var lastArtist = null;

  var handlers = {
    play: function () {
      try {
        WN.log('mediasession', 'play');
        return WN.play();
      } catch (e) {
        WN.error('mediasession', e);
      }
    },
    pause: function () {
      try {
        WN.log('mediasession', 'pause');
        WN.pause();
      } catch (e) {
        WN.error('mediasession', e);
      }
    },
    stop: function () {
      try {
        WN.log('mediasession', 'stop');
        WN.pause();
      } catch (e) {
        WN.error('mediasession', e);
      }
    },
    previoustrack: function () {
      try {
        WN.log('mediasession', 'previoustrack');
        return WN.go('prev', { autoplay: true });
      } catch (e) {
        WN.error('mediasession', e);
      }
    },
    nexttrack: function () {
      try {
        WN.log('mediasession', 'nexttrack');
        return WN.go('next', { autoplay: true });
      } catch (e) {
        WN.error('mediasession', e);
      }
    }
  };

  bindAction('play', handlers.play);
  bindAction('pause', handlers.pause);
  bindAction('stop', handlers.stop);
  bindAction('previoustrack', handlers.previoustrack);
  bindAction('nexttrack', handlers.nexttrack);
  // Tắt thanh tua trên màn hình khoá theo thiết kế.
  bindAction('seekto', null);
  bindAction('seekbackward', null);
  bindAction('seekforward', null);

  WN.on('line', function () { update(true); });
  WN.on('mapbuilt', function () { update(false); });
  WN.on('chapterchange', function () { update(false); });

  if (audio) {
    audio.addEventListener('play', onPlay);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('pause', onPaused);
    audio.addEventListener('ended', onPaused);
  }

  update(false);
  if (audio && !audio.paused && !audio.ended) {
    setPlaybackState('playing');
  }

  return {
    update: function () { update(false); },
    handlers: handlers
  };

  function bindAction(action, fn) {
    if (typeof ms.setActionHandler !== 'function') return;
    try {
      ms.setActionHandler(action, fn);
    } catch (e) {
      // Trình duyệt không hỗ trợ action này sẽ ném lỗi, bỏ qua.
    }
  }

  function setPlaybackState(state) {
    try {
      ms.playbackState = state;
    } catch (e) {
      WN.error('mediasession', e);
    }
  }

  function artworkType(url) {
    var clean = String(url || '').split(/[?#]/)[0].toLowerCase();
    if (/\.webp$/.test(clean)) return 'image/webp';
    if (/\.png$/.test(clean)) return 'image/png';
    return 'image/jpeg';
  }

  function update(onlyIfArtistChanged) {
    try {
      var c = WN.chapter();
      var title = c.title || document.title || '';
      var story = c.story || '';
      var n = WN.lineCount();
      var i = WN.isLoaded() ? WN.currentLine() : -1;
      // Firefox Android chỉ hiện title và artist nên đặt "Dòng x/y" ở đầu artist.
      var artist = (n > 0 && i >= 0)
        ? ('Dòng ' + (i + 1) + '/' + n + (story ? ' · ' + story : ''))
        : story;

      if (onlyIfArtistChanged && artist === lastArtist) return;
      lastArtist = artist;

      var cover = c.cover ? String(c.cover).trim() : '';
      var artwork = cover
        ? [{ src: cover, sizes: '512x512', type: artworkType(cover) }]
        : [];

      ms.metadata = new window.MediaMetadata({
        title: title,
        artist: artist,
        album: story,
        artwork: artwork
      });
    } catch (e) {
      WN.error('mediasession', e);
    }
  }

  function onPlay() {
    try {
      setPlaybackState('playing');
      // Một số trình duyệt bỏ metadata khi phần tử media được nạp lại.
      update(false);
    } catch (e) {
      WN.error('mediasession', e);
    }
  }

  function onPlaying() {
    try {
      setPlaybackState('playing');
    } catch (e) {
      WN.error('mediasession', e);
    }
  }

  function onPaused() {
    try {
      setPlaybackState('paused');
    } catch (e) {
      WN.error('mediasession', e);
    }
  }
});
