/* ============================================================
   sp-main.js — SimplePyme Interactive Behaviors
   Vanilla JS, no dependencies, ES2017+
   ============================================================ */

(function () {
  'use strict';

  /* ----------------------------------------------------------
     NAVBAR SCROLL EFFECT
     ---------------------------------------------------------- */
  function initNavbarScroll() {
    var navbar = document.querySelector('.sp-navbar');
    if (!navbar) return;

    function onScroll() {
      if (window.scrollY > 16) {
        navbar.classList.add('sp-navbar--scrolled');
      } else {
        navbar.classList.remove('sp-navbar--scrolled');
      }
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll(); // run once on load
  }

  /* ----------------------------------------------------------
     DESKTOP DROPDOWNS (hover with delay)
     ---------------------------------------------------------- */
  function initDesktopDropdowns() {
    var dropdowns = document.querySelectorAll('.sp-dropdown');
    if (!dropdowns.length) return;

    dropdowns.forEach(function (dropdown) {
      var timer = null;

      dropdown.addEventListener('mouseenter', function () {
        clearTimeout(timer);
        dropdown.classList.add('sp-dropdown--open');
      });

      dropdown.addEventListener('mouseleave', function () {
        timer = setTimeout(function () {
          dropdown.classList.remove('sp-dropdown--open');
        }, 150);
      });

      // Also handle focus for keyboard
      var trigger = dropdown.querySelector('.sp-dropdown__trigger');
      var menu = dropdown.querySelector('.sp-dropdown__menu');

      if (trigger && menu) {
        trigger.addEventListener('click', function (e) {
          // On touch / small screens this shouldn't open (mobile menu handles it)
          if (window.innerWidth < 1024) return;
          e.preventDefault();
          dropdown.classList.toggle('sp-dropdown--open');
        });

        trigger.setAttribute('aria-haspopup', 'true');
        trigger.setAttribute('aria-expanded', 'false');

        var observer = new MutationObserver(function () {
          var isOpen = dropdown.classList.contains('sp-dropdown--open');
          trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        });

        observer.observe(dropdown, { attributes: true, attributeFilter: ['class'] });
      }
    });

    // Close on outside click
    document.addEventListener('click', function (e) {
      dropdowns.forEach(function (dropdown) {
        if (!dropdown.contains(e.target)) {
          dropdown.classList.remove('sp-dropdown--open');
        }
      });
    });

    // Keyboard: Escape closes dropdowns
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        dropdowns.forEach(function (dropdown) {
          dropdown.classList.remove('sp-dropdown--open');
        });
      }
    });
  }

  /* ----------------------------------------------------------
     MOBILE MENU TOGGLE
     ---------------------------------------------------------- */
  function initMobileMenu() {
    var hamburger = document.querySelector('.sp-hamburger');
    var mobileMenu = document.querySelector('.sp-mobile-menu');
    var body = document.body;

    if (!hamburger || !mobileMenu) return;

    hamburger.setAttribute('aria-label', 'Abrir menú');
    hamburger.setAttribute('aria-controls', 'sp-mobile-menu');
    hamburger.setAttribute('aria-expanded', 'false');
    mobileMenu.setAttribute('id', 'sp-mobile-menu');
    mobileMenu.setAttribute('aria-hidden', 'true');

    function openMenu() {
      mobileMenu.classList.add('sp-mobile-menu--open');
      hamburger.classList.add('sp-hamburger--open');
      hamburger.setAttribute('aria-expanded', 'true');
      hamburger.setAttribute('aria-label', 'Cerrar menú');
      mobileMenu.setAttribute('aria-hidden', 'false');
      body.style.overflow = 'hidden';
    }

    function closeMenu() {
      mobileMenu.classList.remove('sp-mobile-menu--open');
      hamburger.classList.remove('sp-hamburger--open');
      hamburger.setAttribute('aria-expanded', 'false');
      hamburger.setAttribute('aria-label', 'Abrir menú');
      mobileMenu.setAttribute('aria-hidden', 'true');
      body.style.overflow = '';
    }

    hamburger.addEventListener('click', function () {
      if (mobileMenu.classList.contains('sp-mobile-menu--open')) {
        closeMenu();
      } else {
        openMenu();
      }
    });

    // Close menu when a non-accordion link is clicked
    var mobileLinks = mobileMenu.querySelectorAll('a');
    mobileLinks.forEach(function (link) {
      link.addEventListener('click', function () {
        closeMenu();
      });
    });

    // Close on resize to desktop
    window.addEventListener('resize', function () {
      if (window.innerWidth >= 1024) {
        closeMenu();
      }
    });

    // Close on Escape
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && mobileMenu.classList.contains('sp-mobile-menu--open')) {
        closeMenu();
        hamburger.focus();
      }
    });
  }

  /* ----------------------------------------------------------
     MOBILE ACCORDION DROPDOWNS
     ---------------------------------------------------------- */
  function initMobileAccordion() {
    var triggers = document.querySelectorAll('.sp-mobile-accordion__trigger');
    if (!triggers.length) return;

    triggers.forEach(function (trigger) {
      var item = trigger.closest('.sp-mobile-accordion');
      if (!item) return;

      var content = item.querySelector('.sp-mobile-accordion__content');
      if (!content) return;

      trigger.addEventListener('click', function () {
        var isOpen = item.classList.contains('sp-mobile-accordion--open');

        // Close all
        document.querySelectorAll('.sp-mobile-accordion--open').forEach(function (openItem) {
          openItem.classList.remove('sp-mobile-accordion--open');
          var arrow = openItem.querySelector('.sp-mobile-accordion__arrow');
          if (arrow) arrow.textContent = 'expand_more';
        });

        // Open current if was closed
        if (!isOpen) {
          item.classList.add('sp-mobile-accordion--open');
          var arrow = item.querySelector('.sp-mobile-accordion__arrow');
          if (arrow) arrow.textContent = 'expand_less';
        }
      });
    });
  }

  /* ----------------------------------------------------------
     SCROLL-TRIGGERED ANIMATIONS
     ---------------------------------------------------------- */
  function initScrollAnimations() {
    var elements = document.querySelectorAll('.sp-animate');
    if (!elements.length) return;

    if (!('IntersectionObserver' in window)) {
      // Fallback for old browsers
      elements.forEach(function (el) {
        el.classList.add('sp-animate--visible');
      });
      return;
    }

    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('sp-animate--visible');
            observer.unobserve(entry.target);
          }
        });
      },
      {
        root: null,
        rootMargin: '0px 0px -60px 0px',
        threshold: 0.1
      }
    );

    elements.forEach(function (el) {
      observer.observe(el);
    });
  }

  /* ----------------------------------------------------------
     ACTIVE NAV ITEM HIGHLIGHT
     ---------------------------------------------------------- */
  function initActiveNav() {
    var currentPath = window.location.pathname.split('/').pop() || 'index.html';
    var navLinks = document.querySelectorAll('.sp-navbar__link[href], .sp-dropdown__item[href]');

    navLinks.forEach(function (link) {
      var href = link.getAttribute('href');
      if (!href) return;
      var linkFile = href.split('/').pop().split('#')[0];
      if (linkFile === currentPath) {
        var navItem = link.closest('.sp-navbar__item') || link.closest('.sp-dropdown');
        if (navItem) navItem.classList.add('sp-navbar__item--active');
      }
    });
  }

  /* ----------------------------------------------------------
     SMOOTH SCROLL FOR ANCHOR LINKS
     ---------------------------------------------------------- */
  function initSmoothScroll() {
    document.querySelectorAll('a[href^="#"]').forEach(function (anchor) {
      anchor.addEventListener('click', function (e) {
        var targetId = this.getAttribute('href').slice(1);
        if (!targetId) return;
        var target = document.getElementById(targetId);
        if (!target) return;
        e.preventDefault();
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  /* ----------------------------------------------------------
     CONTACT FORM HANDLER
     ---------------------------------------------------------- */
  function initContactForms() {
    var forms = document.querySelectorAll('.sp-contact-form');
    if (!forms.length) return;

    forms.forEach(function (form) {
      var successMsg = form.parentElement.querySelector('.sp-form__success');

      form.addEventListener('submit', function (e) {
        e.preventDefault();

        // Basic validation
        var requiredFields = form.querySelectorAll('[required]');
        var hasErrors = false;

        requiredFields.forEach(function (field) {
          if (!field.value.trim()) {
            field.style.borderColor = 'var(--sp-error)';
            hasErrors = true;
          } else {
            field.style.borderColor = '';
          }
        });

        if (hasErrors) return;

        // Simulate submission (replace with real endpoint)
        var submitBtn = form.querySelector('[type="submit"]');
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Enviando...';
        }

        // Simulate async delay
        setTimeout(function () {
          form.style.display = 'none';
          if (successMsg) {
            successMsg.classList.add('sp-form__success--visible');
          }
          // Re-enable after a few seconds in case user wants to re-submit
        }, 800);
      });

      // Clear error styles on input
      form.querySelectorAll('.sp-input, .sp-textarea, .sp-select').forEach(function (field) {
        field.addEventListener('input', function () {
          this.style.borderColor = '';
        });
      });
    });
  }

  /* ----------------------------------------------------------
     WHATSAPP FLOATING BUTTON
     ---------------------------------------------------------- */
  function initWhatsAppFloat() {
    var btn = document.querySelector('.sp-whatsapp-float');
    if (!btn) return;

    // Show after 3 seconds on the page
    btn.style.opacity = '0';
    btn.style.transform = 'scale(0.8)';
    btn.style.transition = 'opacity 0.4s ease, transform 0.4s ease';

    setTimeout(function () {
      btn.style.opacity = '1';
      btn.style.transform = 'scale(1)';
    }, 3000);
  }

  /* ----------------------------------------------------------
     HERO PARALLAX (subtle, desktop only)
     ---------------------------------------------------------- */
  function initParallax() {
    var heroBlob = document.querySelector('.sp-hero__blob');
    if (!heroBlob) return;

    window.addEventListener('scroll', function () {
      if (window.innerWidth < 768) return;
      var scrolled = window.scrollY;
      heroBlob.style.transform = 'translateY(' + scrolled * 0.15 + 'px)';
    }, { passive: true });
  }

  /* ----------------------------------------------------------
     STATS COUNTER ANIMATION
     ---------------------------------------------------------- */
  function initStatsCounter() {
    var stats = document.querySelectorAll('.sp-stat__number[data-target]');
    if (!stats.length) return;

    if (!('IntersectionObserver' in window)) return;

    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var el = entry.target;
        var target = parseInt(el.getAttribute('data-target'), 10);
        var suffix = el.getAttribute('data-suffix') || '';
        var duration = 1200;
        var startTime = null;
        var startVal = 0;

        function step(timestamp) {
          if (!startTime) startTime = timestamp;
          var progress = Math.min((timestamp - startTime) / duration, 1);
          var eased = 1 - Math.pow(1 - progress, 3); // ease-out cubic
          var current = Math.round(startVal + (target - startVal) * eased);
          el.textContent = current + suffix;
          if (progress < 1) {
            requestAnimationFrame(step);
          }
        }

        requestAnimationFrame(step);
        observer.unobserve(el);
      });
    }, { threshold: 0.5 });

    stats.forEach(function (stat) {
      observer.observe(stat);
    });
  }

  /* ----------------------------------------------------------
     INIT ALL
     ---------------------------------------------------------- */
  function init() {
    initNavbarScroll();
    initDesktopDropdowns();
    initMobileMenu();
    initMobileAccordion();
    initScrollAnimations();
    initActiveNav();
    initSmoothScroll();
    initContactForms();
    initWhatsAppFloat();
    initParallax();
    initStatsCounter();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
