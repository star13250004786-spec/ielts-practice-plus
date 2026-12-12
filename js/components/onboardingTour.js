/**
 * Onboarding Tour - 首次引导流程组件
 * 用于引导新用户了解系统各项功能
 * 兼容 file:// 协议
 */
(function (global) {
  'use strict';

  // 存储键名
  const STORAGE_KEYS = {
    COMPLETED: 'onboardingCompleted',
    CURRENT_STEP: 'onboardingStep',
    LAST_SHOWN: 'onboardingLastShown'
  };

  // 默认步骤配置
  const DEFAULT_STEPS = [
    {
      id: 'welcome',
      target: null,
      title: '👋 欢迎使用考试总览系统',
      content: '这是一个专为雅思备考设计的练习系统，提供阅读、听力练习和词汇背诵等功能。让我们快速了解一下各项功能吧！',
      position: 'center',
      showSkip: false,
      showPrev: false,
      nextText: '开始探索',
      activateView: null
    },
    {
      id: 'navigation',
      target: '.main-nav',
      title: '📍 导航栏',
      content: '顶部导航栏包含 5 个主要功能区：总览、题库浏览、练习记录、更多工具和设置。点击即可切换不同功能。',
      position: 'bottom',
      showSkip: true,
      showPrev: true,
      nextText: '下一步',
      activateView: null
    },
    {
      id: 'overview',
      target: '#overview-view',
      title: '📊 学习总览',
      content: '这里显示您的学习数据统计，包括分类卡片、练习进度和成绩趋势。帮助您全面了解学习情况。',
      position: 'right',
      showSkip: true,
      showPrev: true,
      nextText: '下一步',
      activateView: 'overview'
    },
    {
      id: 'browse',
      target: '#browse-view',
      title: '📚 题库浏览',
      content: '浏览所有可用题目，支持搜索、筛选和排序功能。点击题目即可开始练习或查看解析。',
      position: 'right',
      showSkip: true,
      showPrev: true,
      nextText: '下一步',
      activateView: 'browse'
    },
    {
      id: 'practice',
      target: '#practice-view',
      title: '📝 练习记录',
      content: '查看您的练习历史、成绩统计和学习时长，追踪学习进度和成长轨迹。',
      position: 'right',
      showSkip: true,
      showPrev: true,
      nextText: '下一步',
      activateView: 'practice'
    },
    {
      id: 'review-mode',
      title: '📖 回顾模式',
      content: '接下来我们将学习如何使用回顾模式查看练习解析。',
      position: 'right',
      showSkip: true,
      showPrev: true,
      nextText: '下一步',
      activateView: 'practice',
      // 子步骤流程
      subSteps: [
        {
          id: 'inject-demo-record',
          action: 'injectDemoRecord',
          title: '📝 示例记录已添加',
          content: '我们已为您添加了一条示例练习记录，请点击“我知道了”继续。',
          target: '.history-item[data-record-id="demo-onboarding-record"]',
          position: 'right',
          nextText: '我知道了',
          lockScroll: true,     // 禁止用户滚动页面
          lockPointer: true     // 禁止用户点击非引导元素
        },
        {
          id: 'click-history-item',
          title: '👆 点击记录标题进入详情',
          content: '点击下方这条示例记录的标题，可以打开练习记录详情页。',
          target: '#history-list .history-record-item[data-record-id="demo-onboarding-record"] .practice-record-title',
          position: 'right',
          nextText: '下一步',
          lockScroll: true,
          waitForClick: true,
          hideNext: true        // 隐藏下一步按钮，强制点击目标
        },
        {
          id: 'modal-opened',
          title: '📋 练习记录详情',
          content: '这里是练习记录详情弹窗，您可以看到本次练习的详细信息和成绩。',
          target: '#practice-record-modal .modal-container',
          position: 'right',
          nextText: '下一步',
          waitForElement: '#practice-record-modal',
          lockScroll: true,
          lockPointer: true     // 禁止点击详情内的入口
        },
        {
          id: 'click-review-mode',
          title: '📖 进入回顾模式',
          content: '点击上方标题（回顾模式触发器），可以进入该记录的回放/回顾模式。',
          target: '#practice-record-modal .record-summary-replay-trigger',
          position: 'bottom',
          nextText: '下一步',
          waitForClick: true,
          hideNext: true,       // 隐藏下一步按钮，强制点击触发器
          lockScroll: true
        },
        {
          id: 'review-mode-active',
          title: '👋 小贴士',
          content: '该练习记录缺少数据哦，等待您的数据后即可使用回顾模式。',
          target: null,
          position: 'center',
          nextText: '我知道了',
          lockScroll: true
        }
      ]
    },
    {
      id: 'more',
      target: '#more-view',
      title: '🛠️ 更多工具',
      content: '访问写作评分、全屏时钟、单词背诵和成就系统等辅助工具，全方位提升备考效率。',
      position: 'right',
      showSkip: true,
      showPrev: true,
      nextText: '下一步',
      activateView: 'more'
    },
    {
      id: 'settings',
      target: '#settings-view',
      title: '⚙️ 系统设置',
      content: '管理主题切换、数据备份导入导出、题库配置等系统选项。个性化您的学习体验！',
      position: 'right',
      showSkip: true,
      showPrev: true,
      nextText: '下一步',
      activateView: 'settings'
    },
    {
      id: 'data-management',
      title: '💾 数据迁移与管理',
      content: '这里是数据安全的核心。当系统发布新版本时，您可以通过导出和导入功能轻松搬家。',
      position: 'right',
      showSkip: true,
      showPrev: true,
      nextText: '下一步',
      activateView: 'settings',
      subSteps: [
        {
          id: 'data-mgmt-intro',
          target: '.data-management-panel',
          title: '📂 数据管理面板',
          content: '集中管理您的练习资产。在转移到新版本前，请务必先备份或导出。',
          position: 'right',
          nextText: '下一步',
          lockScroll: true
        },
        {
          id: 'export-data',
          target: '#export-data-btn',
          title: '📤 导出数据',
          content: '点击“导出数据”，系统会生成包含所有练习历史的 JSON 文件。请妥善保存此文件，它是您迁移到新版本的通行证。',
          position: 'top',
          nextText: '下一步',
          lockScroll: true,
          disableHighlightPointer: true,
          offsetY: 10
        },
        {
          id: 'import-data',
          target: '#import-data-btn',
          title: '📥 导入数据',
          content: '在下载并运行新版本后，点击“导入数据”并选择之前导出的 JSON 文件，即可一键找回所有练习历史。',
          position: 'top',
          nextText: '下一步',
          lockScroll: true,
          disableHighlightPointer: true
        }
      ]
    },
    {
      id: 'theme-switcher-guide',
      target: '#theme-switcher-btn-entry',
      title: '🎨 主题切换',
      content: '当您使用动态背景遇到卡顿时可切换为静态主题',
      position: 'top',
      showSkip: true,
      showPrev: true,
      nextText: '下一步',
      activateView: 'settings',
      disableHighlightPointer: true
    },
    {
      id: 'completion',
      target: null,
      title: '🎉 恭喜完成！',
      content: '您已了解系统的所有核心功能。现在开始您的雅思备考之旅吧！祝您取得理想的成绩。',
      position: 'center',
      showSkip: false,
      showPrev: true,
      nextText: '开始练习',
      activateView: 'overview'
    }
  ];

  // 状态管理器
  class TourStateManager {
    constructor() {
      this._storage = this._getStorage();
    }

    _getStorage() {
      try {
        localStorage.setItem('__test__', '1');
        localStorage.removeItem('__test__');
        return localStorage;
      } catch (e) {
        // 降级到内存存储
        const mem = {};
        return {
          getItem: (k) => mem[k] || null,
          setItem: (k, v) => { mem[k] = String(v); },
          removeItem: (k) => { delete mem[k]; }
        };
      }
    }

    isCompleted() {
      return this._storage.getItem(STORAGE_KEYS.COMPLETED) === 'true';
    }

    getCurrentStep() {
      const step = this._storage.getItem(STORAGE_KEYS.CURRENT_STEP);
      return step ? parseInt(step, 10) : 0;
    }

    setStep(step) {
      this._storage.setItem(STORAGE_KEYS.CURRENT_STEP, step);
      this._storage.setItem(STORAGE_KEYS.LAST_SHOWN, Date.now());
    }

    markCompleted() {
      this._storage.setItem(STORAGE_KEYS.COMPLETED, 'true');
      this._storage.removeItem(STORAGE_KEYS.CURRENT_STEP);
    }

    reset() {
      this._storage.removeItem(STORAGE_KEYS.COMPLETED);
      this._storage.removeItem(STORAGE_KEYS.CURRENT_STEP);
      this._storage.removeItem(STORAGE_KEYS.LAST_SHOWN);
    }
  }

  // 渲染器
  class TourRenderer {
    constructor() {
      this._overlay = null;
      this._tooltip = null;
      this._highlightEl = null;
      this._holeEl = null;  // 新增：洞元素
    }

    createOverlay() {
      if (this._overlay) return this._overlay;

      this._overlay = document.createElement('div');
      this._overlay.className = 'onboarding-overlay';
      // 关键：遮罩层不阻止点击事件，允许点击穿透
      this._overlay.style.pointerEvents = 'none';
      document.body.appendChild(this._overlay);

      // 创建洞元素
      this._holeEl = document.createElement('div');
      this._holeEl.className = 'onboarding-hole';
      document.body.appendChild(this._holeEl);

      requestAnimationFrame(() => {
        this._overlay.classList.add('is-active');
      });

      return this._overlay;
    }

    createTooltip() {
      if (this._tooltip) this._tooltip.remove();

      this._tooltip = document.createElement('div');
      this._tooltip.className = 'onboarding-tooltip';
      document.body.appendChild(this._tooltip);

      return this._tooltip;
    }

    highlightElement(el, options = {}) {
      this.clearHighlight();
      if (!el) return;

      this._highlightEl = el;

      // 先滚到可见位置，再测量。用 smooth 滚动时矩形坐标在动画期间一直在变，
      // 用户（和自动化工具）按旧坐标点击就会点到旁边的元素 —— 表现就是
      // 「高亮区域怎么点都没反应」。这里改成瞬时滚动，测量才和点击坐标一致。
      try {
        el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
      } catch (_) {
        try {
          el.scrollIntoView();
        } catch (__) {
          // ignore
        }
      }

      // 获取目标元素的位置和大小
      const rect = el.getBoundingClientRect();

      // 设置洞元素的位置和大小
      if (this._holeEl) {
        this._holeEl.style.display = 'block';
        this._holeEl.style.top = rect.top + 'px';
        this._holeEl.style.left = rect.left + 'px';
        this._holeEl.style.width = rect.width + 'px';
        this._holeEl.style.height = rect.height + 'px';
      }

      // 保存原始样式以便恢复
      const originalStyles = {
        position: el.style.position,
        zIndex: el.style.zIndex,
        pointerEvents: el.style.pointerEvents
      };
      el._originalOnboardingStyles = originalStyles;

      const modalContainer = el.closest('.modal-container') || el.closest('.modal-overlay');
      if (modalContainer) {
        el._originalModalZIndex = modalContainer.style.zIndex;
        el._originalModalPosition = modalContainer.style.position;
        modalContainer.style.zIndex = '100005';
        modalContainer.style.position = 'relative';
      }

      // 强制设置目标元素样式使其在遮罩层之上
      el.style.position = 'relative';
      el.style.zIndex = '100006';
      el.style.pointerEvents = options.disablePointer ? 'none' : 'auto';

      el.classList.add('onboarding-highlight');
    }

    clearHighlight() {
      if (this._highlightEl) {
        const el = this._highlightEl;
        el.classList.remove('onboarding-highlight');

        // 恢复原始样式
        if (el._originalOnboardingStyles) {
          el.style.position = el._originalOnboardingStyles.position;
          el.style.zIndex = el._originalOnboardingStyles.zIndex;
          el.style.pointerEvents = el._originalOnboardingStyles.pointerEvents;
          delete el._originalOnboardingStyles;
        }

        const modalContainer = el.closest('.modal-container') || el.closest('.modal-overlay');
        if (modalContainer && el._originalModalZIndex !== undefined) {
          modalContainer.style.zIndex = el._originalModalZIndex;
          modalContainer.style.position = el._originalModalPosition;
          delete el._originalModalZIndex;
          delete el._originalModalPosition;
        }

        this._highlightEl = null;
      }

      // 隐藏洞元素
      if (this._holeEl) {
        this._holeEl.style.display = 'none';
      }
    }

    /**
     * 计算 tooltip 与目标元素/视口的重叠面积。
     * 目标元素必须保持可点击，所以 tooltip 宁可换一个方向，也不要盖住它。
     */
    _overlapArea(a, b) {
      const overlapW = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
      const overlapH = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
      if (overlapW <= 0 || overlapH <= 0) {
        return 0;
      }
      return overlapW * overlapH;
    }

    positionTooltip(target, position, offsetY = 0) {
      if (!this._tooltip) return;

      // 清除旧箭头
      const oldArrow = this._tooltip.querySelector('.onboarding-tooltip__arrow');
      if (oldArrow) oldArrow.remove();

      // 先恢复成可测量的状态（上一次可能设过 center 的 transform）
      this._tooltip.style.transform = 'none';

      if (!target || position === 'center') {
        // 居中显示
        this._tooltip.style.position = 'fixed';
        this._tooltip.style.top = '50%';
        this._tooltip.style.left = '50%';
        this._tooltip.style.transform = 'translate(-50%, -50%)';
        return;
      }

      const rect = target.getBoundingClientRect();
      const tooltipRect = this._tooltip.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const gap = 12;
      const margin = 10;

      const preferred = ['top', 'bottom', 'left', 'right'].indexOf(position) >= 0 ? position : 'right';
      const sides = [preferred].concat(['top', 'bottom', 'left', 'right'].filter((side) => side !== preferred));

      const measure = (side) => {
        let top;
        let left;
        switch (side) {
          case 'top':
            top = rect.top - tooltipRect.height - gap - offsetY;
            left = rect.left + (rect.width - tooltipRect.width) / 2;
            break;
          case 'bottom':
            top = rect.bottom + gap + offsetY;
            left = rect.left + (rect.width - tooltipRect.width) / 2;
            break;
          case 'left':
            top = rect.top + (rect.height - tooltipRect.height) / 2;
            left = rect.left - tooltipRect.width - gap - offsetY;
            break;
          case 'right':
          default:
            top = rect.top + (rect.height - tooltipRect.height) / 2;
            left = rect.right + gap + offsetY;
            break;
        }
        // 夹在视口内，避免 tooltip 跑到屏幕外点不到按钮
        left = Math.max(margin, Math.min(left, vw - tooltipRect.width - margin));
        top = Math.max(margin, Math.min(top, vh - tooltipRect.height - margin));
        return { side, top, left, width: tooltipRect.width, height: tooltipRect.height };
      };

      let best = null;
      sides.forEach((side, index) => {
        const candidate = measure(side);
        // 覆盖高亮目标 = 致命问题（用户点不到目标），权重最高；其次尽量少遮挡页面内容。
        const overlap = this._overlapArea(candidate, rect);
        const outOfView = (candidate.left < margin ? margin - candidate.left : 0)
          + (candidate.top < margin ? margin - candidate.top : 0);
        const score = overlap * 1000 + outOfView * 10 + index;
        if (!best || score < best.score) {
          best = { candidate, score };
        }
      });

      const chosen = (best && best.candidate) || measure(preferred);
      const arrowMap = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
      this._addArrow(arrowMap[chosen.side] || 'left');

      this._tooltip.style.position = 'fixed';
      this._tooltip.style.top = chosen.top + 'px';
      this._tooltip.style.left = chosen.left + 'px';
      this._tooltip.style.transform = 'none';
    }

    _addArrow(direction) {
      const arrow = document.createElement('div');
      arrow.className = `onboarding-tooltip__arrow onboarding-tooltip__arrow--${direction}`;
      this._tooltip.appendChild(arrow);
    }

    renderTooltipContent(step, current, total) {
      if (!this._tooltip) return;

      const progressPercent = ((current + 1) / total) * 100;

      // 需要用户点击高亮区域才能继续的步骤（hideNext）也必须留一个逃生按钮：
      // 一旦目标被遮挡、被禁用或干脆没有渲染出来，用户仍然能继续，不会卡死。
      const nextAction = step.hideNext
        ? '<button class="onboarding-tooltip__btn onboarding-tooltip__btn--skip" data-action="next" data-onboarding-escape="1">跳过这一步</button>'
        : `<button class="onboarding-tooltip__btn onboarding-tooltip__btn--primary" data-action="next">${step.nextText}</button>`;

      this._tooltip.innerHTML = `
        <div class="onboarding-tooltip__progress">
          <div class="onboarding-tooltip__progress-bar">
            <div class="onboarding-tooltip__progress-fill" style="width: ${progressPercent}%"></div>
          </div>
          <span class="onboarding-tooltip__progress-text">${current + 1} / ${total}</span>
        </div>
        <h3 class="onboarding-tooltip__title">${step.title}</h3>
        <p class="onboarding-tooltip__content">${step.content}</p>
        <div class="onboarding-tooltip__actions">
          ${step.showPrev ? '<button class="onboarding-tooltip__btn onboarding-tooltip__btn--secondary" data-action="prev">上一步</button>' : '<div></div>'}
          <div>
            ${step.showSkip ? '<button class="onboarding-tooltip__btn onboarding-tooltip__btn--skip" data-action="skip">跳过</button>' : ''}
            ${nextAction}
          </div>
        </div>
      `;

      requestAnimationFrame(() => {
        this._tooltip?.classList.add('is-visible');
      });
    }

    showWelcome(step) {
      if (!this._tooltip) return;

      this._tooltip.innerHTML = `
        <div class="onboarding-welcome">
          <div class="onboarding-welcome__icon">🎓</div>
          <h3 class="onboarding-tooltip__title">${step.title}</h3>
          <p class="onboarding-tooltip__content">${step.content}</p>
          <button class="onboarding-tooltip__btn onboarding-tooltip__btn--primary" data-action="next" style="margin-top: 16px;">${step.nextText}</button>
        </div>
      `;

      requestAnimationFrame(() => {
        this._tooltip?.classList.add('is-visible');
      });
    }

    /**
     * 轻量提示（不拦截点击），用于「请点击高亮区域」这类引导反馈。
     */
    flashHint(message, duration = 1800) {
      if (!message) return;
      if (this._hintEl) this._hintEl.remove();
      const hint = document.createElement('div');
      hint.className = 'onboarding-hint';
      hint.setAttribute('role', 'status');
      hint.textContent = message;
      this._hintEl = hint;
      document.body.appendChild(hint);
      window.setTimeout(() => {
        hint.remove();
        if (this._hintEl === hint) this._hintEl = null;
      }, duration);
    }

    /**
     * 清理 DOM 节点：不能在 setTimeout 里读取 this._tooltip/_overlay，
     * 因为 destroy() 会先把引用置空，导致异步回调删不到节点，留下
     * 一个透明度为 0 却仍能挡住点击的「幽灵」提示框。
     */
    destroy() {
      this.clearHighlight();
      if (this._hintEl) {
        this._hintEl.remove();
        this._hintEl = null;
      }
      const overlay = this._overlay;
      const tooltip = this._tooltip;
      this._overlay = null;
      this._tooltip = null;

      if (overlay) {
        overlay.classList.remove('is-active');
        overlay.style.pointerEvents = 'none';
        window.setTimeout(() => overlay.remove(), 300);
      }
      if (this._holeEl) {
        this._holeEl.remove();
        this._holeEl = null;
      }
      if (tooltip) {
        tooltip.classList.remove('is-visible');
        tooltip.style.pointerEvents = 'none';
        window.setTimeout(() => tooltip.remove(), 300);
      }
    }
  }

  // 主类
  class OnboardingTour {
    constructor(config = {}) {
      this._stateManager = new TourStateManager();
      this._renderer = new TourRenderer();
      this._steps = config.steps || DEFAULT_STEPS;
      this._currentStep = 0;
      this._isActive = false;
      this._boundKeyHandler = null;
      // 子步骤状态
      this._currentSubStep = 0;
      this._inSubSteps = false;
      // 指针锁 / 等待点击状态
      this._pointerLocked = false;
      this._pointerGuard = null;
      this._waitClickTimer = null;
      this._pendingClickCleanup = null;
      this._waitClickToken = 0;
      // 渲染令牌：延迟渲染时用它判断「这次回调是不是已经过期」，
      // 避免快速连点导致的旧内容覆盖新步骤。
      this._renderToken = 0;
    }

    init() {
      if (this._stateManager.isCompleted()) {
        return;
      }

      // 延迟触发，等待页面渲染
      setTimeout(() => {
        this.start();
      }, 1500);
    }

    start(fromBeginning = false) {
      if (this._isActive) return;

      // 清掉上一次可能残留的引导节点（透明但仍会挡住点击的提示框/遮罩）
      document
        .querySelectorAll('.onboarding-overlay, .onboarding-hole, .onboarding-tooltip, .onboarding-hint, #onboarding-pointer-intercept')
        .forEach((node) => node.remove());

      // 每次都从干净的子步骤状态开始。否则再次「显示引导」时会沿用上一次的
      // 子步骤编号（例如停在「等待点击回顾触发器」），目标不在页面上就会卡死。
      this._inSubSteps = false;
      this._currentSubStep = 0;
      this._cancelPendingClick();

      this._currentStep = fromBeginning ? 0 : this._stateManager.getCurrentStep();
      if (!Number.isFinite(this._currentStep) || this._currentStep < 0 || this._currentStep >= this._steps.length) {
        this._currentStep = 0;
      }
      this._isActive = true;

      // 重新创建遮罩与提示框
      this._renderer._overlay = null;
      this._renderer._tooltip = null;
      this._renderer.createOverlay();
      this._renderer.createTooltip();

      // 绑定键盘事件
      this._boundKeyHandler = this._handleKeydown.bind(this);
      document.addEventListener('keydown', this._boundKeyHandler);

      this._showCurrentStep();
    }

    stop() {
      this._isActive = false;
      // 让所有还在等待/延迟中的回调失效
      this._renderToken += 1;
      this._inSubSteps = false;
      this._currentSubStep = 0;
      this._cancelPendingClick();
      this._unlockScroll();
      this._unlockPointer();
      this._renderer.destroy();

      if (this._boundKeyHandler) {
        document.removeEventListener('keydown', this._boundKeyHandler);
        this._boundKeyHandler = null;
      }
    }

    reset() {
      this.stop();
      this._stateManager.reset();
    }

    // ===== 滚动与指针锁定 =====
    /**
     * 锁定页面滚动。
     *
     * 这里刻意不用 body { position: fixed } 的做法：那会把 body 变成定位容器，
     * 滚动位置靠负 top 补偿，导致某些浏览器 / 自动化环境下的点击坐标换算错位，
     * 高亮元素明明看得见却点不到。overflow: hidden 不改变布局，足够拦住滚动。
     */
    _lockScroll() {
      if (document.body.classList.contains('onboarding-scroll-locked')) {
        return;
      }
      this._savedScrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      this._savedHtmlOverflow = document.documentElement.style.overflow;
      this._savedBodyOverflow = document.body.style.overflow;
      document.body.classList.add('onboarding-scroll-locked');
      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';
    }

    _unlockScroll() {
      if (!document.body.classList.contains('onboarding-scroll-locked')) {
        return;
      }
      document.body.classList.remove('onboarding-scroll-locked');
      document.documentElement.style.overflow = this._savedHtmlOverflow || '';
      document.body.style.overflow = this._savedBodyOverflow || '';
      this._savedHtmlOverflow = '';
      this._savedBodyOverflow = '';
      this._savedScrollTop = 0;
    }

    /**
     * 指针锁：禁止点击引导之外的元素。
     *
     * 这里不再用覆盖全屏的 div 去拦截点击。原因是高亮元素通常被某个
     * 「position: relative + z-index: 1」的祖先元素包着，会形成层叠上下文，
     * 子元素上的 z-index: 100001 也跳不出祖先的层级，于是覆盖层(99998)
     * 永远压在高亮元素上面 —— 用户看得到高亮、却怎么点都没反应。
     *
     * 改成在 document 捕获阶段拦截：命中的不是提示框/高亮元素就吞掉事件。
     * 这样既不依赖 z-index，也不会挡住引导本身要用户点的元素。
     */
    _lockPointer() {
      this._pointerLocked = true;
      if (this._pointerGuard) return;

      const guard = (event) => {
        if (!this._isActive || !this._pointerLocked) {
          return;
        }
        // 只拦真实用户点击。代码里的 element.click()（例如切换视图、打开弹窗）
        // 必须放行，否则引导自己会被自己的指针锁卡住。
        if (event.isTrusted === false) {
          return;
        }
        const target = event.target;
        const tooltip = this._renderer._tooltip;
        const highlight = this._renderer._highlightEl;
        const allowed = (tooltip && tooltip.contains(target))
          || (highlight && (highlight === target || highlight.contains(target)))
          || (target && typeof target.closest === 'function' && target.closest('.onboarding-tooltip, .onboarding-hint'));
        if (allowed) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        this._renderer.flashHint('请点击高亮区域，或点「跳过这一步」继续');
      };

      this._pointerGuard = guard;
      document.addEventListener('click', guard, true);
    }

    _unlockPointer() {
      this._pointerLocked = false;
      if (this._pointerGuard) {
        document.removeEventListener('click', this._pointerGuard, true);
        this._pointerGuard = null;
      }
      // 兼容旧版本可能残留在页面上的覆盖层
      const intercept = document.getElementById('onboarding-pointer-intercept');
      if (intercept) intercept.remove();
    }

    getStatus() {
      return {
        completed: this._stateManager.isCompleted(),
        currentStep: this._currentStep,
        totalSteps: this._steps.length
      };
    }

    goToStep(step) {
      if (step < 0 || step >= this._steps.length) return;
      this._currentStep = step;
      this._stateManager.setStep(step);
      this._showCurrentStep();
    }

    registerSteps(steps) {
      this._steps = steps;
    }

    _activateView(viewId) {
      if (!viewId) return;

      // 方法 1: 尝试点击对应的导航按钮
      const navMap = {
        'overview': '[data-view="overview"]',
        'browse': '[data-view="browse"]',
        'practice': '[data-view="practice"]',
        'more': '[data-view="more"]',
        'settings': '[data-view="settings"]'
      };

      const selector = navMap[viewId];
      if (selector) {
        const navBtn = document.querySelector(selector);
        if (navBtn) {
          navBtn.click();
          return;
        }
      }

      // 方法 2: 直接显示目标视图（如果导航按钮不存在）
      const viewMap = {
        'overview': '#overview-view',
        'browse': '#browse-view',
        'practice': '#practice-view',
        'more': '#more-view',
        'settings': '#settings-view'
      };

      const viewSelector = viewMap[viewId];
      if (viewSelector) {
        const targetView = document.querySelector(viewSelector);
        if (targetView) {
          // 隐藏所有视图
          document.querySelectorAll('.view-container, [id$="-view"]').forEach(v => {
            v.style.display = 'none';
          });
          // 显示目标视图
          targetView.style.display = 'block';
        }
      }
    }

    /**
     * 步骤切换期间冻结提示框上的按钮。
     * 子步骤要等 100~700ms 才渲染，这段时间里旧按钮仍然可点，
     * 用户连点就会把引导一次推过好几步（旧内容覆盖新步骤）。
     */
    _beginStepTransition() {
      const tooltip = this._renderer._tooltip;
      if (tooltip) {
        tooltip.classList.add('is-transitioning');
        tooltip.setAttribute('aria-busy', 'true');
      }
    }

    _endStepTransition() {
      const tooltip = this._renderer._tooltip;
      if (tooltip) {
        tooltip.classList.remove('is-transitioning');
        tooltip.removeAttribute('aria-busy');
      }
    }

    _showCurrentStep() {
      const step = this._steps[this._currentStep];
      if (!step) {
        this._complete();
        return;
      }

      const token = ++this._renderToken;
      this._beginStepTransition();
      this._stateManager.setStep(this._currentStep);

      // 先激活对应视图
      this._activateView(step.activateView);

      // 检查是否有子步骤
      if (!step.subSteps && this._inSubSteps) {
        // 上一次停留的子步骤状态不应污染没有子步骤的主步骤
        this._inSubSteps = false;
        this._currentSubStep = 0;
      }
      if (step.subSteps && !this._inSubSteps) {
        this._inSubSteps = true;
        this._currentSubStep = 0;
      }

      // 如果当前在子步骤中
      if (this._inSubSteps && step.subSteps) {
        this._showSubStep(step);
        return;
      }

      // 如果需要等待元素出现
      if (step.waitForElement && step.target) {
        // 先触发按钮打开模态框
        if (step.triggerElement) {
          const triggerEl = document.querySelector(step.triggerElement);
          if (triggerEl) {
            triggerEl.click();
          }
        }
        this._renderer.flashHint('正在准备下一步…', 2200);
        this._waitForElement(step.target, () => {
          if (token !== this._renderToken) return;
          this._showStepContent(step);
        }, 3000, token);
        return;
      }

      // 应用滚动锁与指针锁
      if (step.lockScroll) {
        this._lockScroll();
      } else {
        this._unlockScroll();
      }

      if (step.lockPointer && !step.waitForClick) {
        this._lockPointer();
      } else {
        this._unlockPointer();
      }

      this._showStepContent(step);
    }

    _showSubStep(parentStep) {
      const subStep = parentStep.subSteps[this._currentSubStep];
      if (!subStep) {
        this._inSubSteps = false;
        this._currentStep++;
        this._showCurrentStep();
        return;
      }

      const token = ++this._renderToken;
      this._beginStepTransition();

      // 执行子步骤动作
      if (subStep.action === 'injectDemoRecord') {
        this._renderer.flashHint('正在添加示例练习记录…', 1600);
        this._injectDemoRecord();
      }

      // 等待元素出现
      if (subStep.waitForElement) {
        this._renderer.flashHint('正在打开练习记录详情…', 2600);
        this._waitForElement(subStep.waitForElement, () => {
          if (token !== this._renderToken) return;
          this._showSubStepContent(subStep, parentStep);
        }, 3000, token);
        return;
      }

      this._showSubStepContent(subStep, parentStep);
    }

    _showSubStepContent(subStep, parentStep) {
      // inject-demo-record 需要等待 DOM 刷新后再定位
      const delay = (subStep.action === 'injectDemoRecord') ? 700 : 100;
      const token = this._renderToken;
      // 取消上一步可能还挂着的「等待点击」，避免旧监听器把引导再次推进
      this._cancelPendingClick();
      setTimeout(() => {
        // 快速连点时，旧步骤的延迟渲染不应该再覆盖当前步骤
        if (token !== this._renderToken) return;
        this._renderer._tooltip?.classList.remove('is-visible');

        // 应用滚动锁
        if (subStep.lockScroll) {
          this._lockScroll();
        } else {
          this._unlockScroll();
        }

        // 应用指针锁（不是 waitForClick 步骤才锁，防止误操作）
        if (subStep.lockPointer) {
          this._lockPointer();
        } else {
          this._unlockPointer();
        }

        const targetEl = subStep.target ? document.querySelector(subStep.target) : null;
        this._renderer.highlightElement(targetEl, { disablePointer: subStep.disableHighlightPointer });

        const totalSteps = parentStep.subSteps.length;
        // 先渲染内容再定位：否则量到的还是上一步提示框的高度，位置会偏
        this._renderer.renderTooltipContent(subStep, this._currentSubStep, totalSteps);
        this._renderer.positionTooltip(targetEl, subStep.position, subStep.offsetY);

        // 绑定子步骤按钮事件
        this._bindSubStepButtonActions(parentStep);
        this._endStepTransition();

        // 如果需要等待点击
        if (subStep.waitForClick) {
          if (!targetEl) {
            // 目标没渲染出来（例如示例记录注入失败）时不能停在「没有任何按钮」的步骤上
            this._renderer.flashHint('没找到要点击的区域，可点「跳过这一步」继续', 2600);
          } else {
            this._waitForElementClick(targetEl, () => {
              this._unlockScroll();
              this._unlockPointer();
              this._currentSubStep++;
              this._showSubStep(parentStep);
            });
          }
        }
      }, delay);
    }

    _bindSubStepButtonActions(parentStep) {
      const tooltip = this._renderer._tooltip;
      if (!tooltip) return;

      tooltip.querySelectorAll('[data-action]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          // 用 currentTarget：按钮内部即使包了图标/文字节点也不会取错 action
          const action = e.currentTarget.dataset.action;

          switch (action) {
            case 'next':
              this._cancelPendingClick();
              this._currentSubStep++;
              if (this._currentSubStep >= parentStep.subSteps.length) {
                this._inSubSteps = false;
                this._currentStep++;
              }
              this._showCurrentStep();
              break;
            case 'prev':
              this._cancelPendingClick();
              if (this._currentSubStep > 0) {
                this._currentSubStep--;
                this._showSubStep(parentStep);
              }
              break;
            case 'skip':
              this._cancelPendingClick();
              this._inSubSteps = false;
              this._currentStep++;
              this._showCurrentStep();
              break;
          }
        });
      });
    }

    _clearWaitClickTimer() {
      if (this._waitClickTimer) {
        window.clearTimeout(this._waitClickTimer);
        this._waitClickTimer = null;
      }
    }

    _cancelPendingClick() {
      this._waitClickToken += 1;
      this._clearWaitClickTimer();
      if (typeof this._pendingClickCleanup === 'function') {
        this._pendingClickCleanup();
        this._pendingClickCleanup = null;
      }
    }

    _waitForElementClick(element, callback) {
      this._cancelPendingClick();
      if (!element) {
        // 没有目标就不阻塞流程
        this._renderer.flashHint('没找到要点击的区域，可点「跳过这一步」继续', 2600);
        return;
      }

      let settled = false;
      const cleanup = () => {
        element.removeEventListener('click', onClick);
        document.removeEventListener('click', documentClick, true);
        this._clearWaitClickTimer();
        if (this._pendingClickCleanup === cancel) {
          this._pendingClickCleanup = null;
        }
      };
      const advance = () => {
        if (settled) return;
        settled = true;
        cleanup();
        callback();
      };
      const onClick = () => advance();
      const documentClick = (event) => {
        const target = event.target;
        if (element === target || (target && element.contains(target))) {
          advance();
        }
      };
      const cancel = () => {
        settled = true;
        cleanup();
      };

      this._pendingClickCleanup = cancel;
      element.addEventListener('click', onClick);
      // 捕获阶段兜底：即使点击被别处 stopPropagation，也能识别为对目标的点击
      document.addEventListener('click', documentClick, true);

      // 目标存在但一直被遮挡/禁用时，提示用户用逃生按钮继续
      this._waitClickTimer = window.setTimeout(() => {
        if (settled) return;
        this._renderer.flashHint('点不到高亮区域？可以点「跳过这一步」继续', 2600);
      }, 6000);
    }

    _injectDemoRecord() {
      const demoRecordObj = {
        id: 'demo-onboarding-record',
        type: 'reading',
        title: '示例练习 - 阅读 Passage 1',
        metadata: {
          examTitle: '示例练习 - 阅读 Passage 1',
          category: '官方真题'
        },
        score: 25,
        totalQuestions: 40,
        accuracy: 0.625,
        percentage: 62.5,
        correctAnswers: 25,
        duration: 1200,
        date: new Date().toISOString(),
        questions: []
      };

      // 注意：全局小写形式为 window.dataRepositories
      const repos = window.dataRepositories;
      if (repos && repos.practice) {
        repos.practice.upsert(demoRecordObj).then(() => {
          // 尝试触发界面刷新
          if (typeof window.syncPracticeRecords === 'function') {
            window.syncPracticeRecords({ forceRender: true });
          } else if (window.app && typeof window.app.renderPracticeHistory === 'function') {
            window.app.renderPracticeHistory();
          } else {
            // 广播事件，主应用处监听并重载
            window.dispatchEvent(new CustomEvent('practiceRecordsUpdated', { detail: { source: 'onboarding' } }));
          }
        }).catch(err => {
          console.error('[Onboarding] 注入示例记录失败:', err);
        });
      } else {
        console.warn('[Onboarding] window.dataRepositories.practice 不可用，无法注入示例记录');
      }
    }

    _cleanupDemoRecord() {
      const repos = window.dataRepositories;
      if (repos && repos.practice) {
        repos.practice.removeById('demo-onboarding-record').then(() => {
          if (typeof window.syncPracticeRecords === 'function') {
            window.syncPracticeRecords({ forceRender: true });
          } else if (window.app && typeof window.app.renderPracticeHistory === 'function') {
            window.app.renderPracticeHistory();
          } else {
            window.dispatchEvent(new CustomEvent('practiceRecordsUpdated', { detail: { source: 'onboarding-cleanup' } }));
          }
        }).catch(err => {
          console.warn('[Onboarding] 清理示例记录失败:', err);
        });
      }
    }

    _showStepContent(step) {
      // 取消上一步可能还挂着的「等待点击」
      this._cancelPendingClick();
      const token = this._renderToken;
      // 等待视图切换完成后再显示提示
      setTimeout(() => {
        if (token !== this._renderToken) return;
        // 隐藏提示框以重新定位
        this._renderer._tooltip?.classList.remove('is-visible');

        // 高亮目标元素
        const targetEl = step.target ? document.querySelector(step.target) : null;
        this._renderer.highlightElement(targetEl, { disablePointer: step.disableHighlightPointer });

        // 渲染内容（先渲染再定位，量到的尺寸才准确）
        if (step.id === 'welcome') {
          this._renderer.showWelcome(step);
        } else {
          this._renderer.renderTooltipContent(step, this._currentStep, this._steps.length);
        }

        // 定位提示框
        this._renderer.positionTooltip(targetEl, step.position, step.offsetY);

        // 绑定按钮事件
        this._bindButtonActions();
        this._endStepTransition();
      }, 100);
    }

    _waitForElement(selector, callback, maxWait = 3000, token = this._renderToken) {
      const startTime = Date.now();

      const check = () => {
        // 步骤已经切换，这次等待作废
        if (token !== this._renderToken) {
          return;
        }
        const el = document.querySelector(selector);
        if (el) {
          callback();
          return;
        }

        if (Date.now() - startTime > maxWait) {
          // 超时后跳过该步骤
          console.warn(`[Onboarding] 等待元素超时: ${selector}`);
          if (this._inSubSteps) {
            this._currentSubStep++;
            const parentStep = this._steps[this._currentStep];
            if (parentStep && parentStep.subSteps) {
              if (this._currentSubStep >= parentStep.subSteps.length) {
                this._inSubSteps = false;
                this._currentStep++;
              }
            }
          } else {
            this._currentStep++;
          }
          this._showCurrentStep();
          return;
        }

        setTimeout(check, 200);
      };

      check();
    }

    _bindButtonActions() {
      const tooltip = this._renderer._tooltip;
      if (!tooltip) return;

      tooltip.querySelectorAll('[data-action]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const action = e.currentTarget.dataset.action;

          switch (action) {
            case 'next':
              this._next();
              break;
            case 'prev':
              this._prev();
              break;
            case 'skip':
              this._skip();
              break;
          }
        });
      });
    }

    _next() {
      this._cancelPendingClick();
      // 如果当前在子步骤中
      if (this._inSubSteps) {
        const parentStep = this._steps[this._currentStep];
        if (parentStep && parentStep.subSteps) {
          this._currentSubStep++;
          if (this._currentSubStep >= parentStep.subSteps.length) {
            this._inSubSteps = false;
            this._currentStep++;
          }
          this._showCurrentStep();
          return;
        }
      }

      if (this._currentStep >= this._steps.length - 1) {
        this._complete();
        return;
      }
      this._currentStep++;
      this._showCurrentStep();
    }

    _prev() {
      this._cancelPendingClick();
      // 如果当前在子步骤中
      if (this._inSubSteps) {
        if (this._currentSubStep > 0) {
          this._currentSubStep--;
          const parentStep = this._steps[this._currentStep];
          if (parentStep && parentStep.subSteps) {
            this._showSubStep(parentStep);
          }
          return;
        }
        // 如果已经在第一个子步骤，返回到上一个主步骤
        this._inSubSteps = false;
      }

      if (this._currentStep <= 0) return;
      this._currentStep--;
      this._showCurrentStep();
    }

    _skip() {
      this._cleanupDemoRecord();
      this._complete();
    }

    _complete() {
      this._cleanupDemoRecord();
      this._stateManager.markCompleted();
      this.stop();
    }

    _handleKeydown(e) {
      switch (e.key) {
        case 'Escape':
          this._skip();
          break;
        case 'ArrowRight':
          this._next();
          break;
        case 'ArrowLeft':
          this._prev();
          break;
      }
    }
  }

  // 全局暴露
  const tour = new OnboardingTour();

  global.OnboardingTour = {
    init: () => tour.init(),
    start: (fromBeginning) => tour.start(fromBeginning),
    stop: () => tour.stop(),
    reset: () => tour.reset(),
    getStatus: () => tour.getStatus(),
    goToStep: (step) => tour.goToStep(step),
    registerSteps: (steps) => tour.registerSteps(steps)
  };

})(typeof window !== 'undefined' ? window : globalThis);
