const StudyHome = {
    init() {
        const tools = document.querySelector('.tool-shortcuts');
        tools.addEventListener('click', event => {
            const button = event.target.closest('[data-study-tool]');
            if (button) this.selectTool(button.dataset.studyTool);
        });
        this.selectTool('tool-tasks');
        document.getElementById('videosSearch').addEventListener('input', () => PortalUI.renderVideos());
        document.getElementById('filesSearch').addEventListener('input', () => FilesManager.render());
        const desktop = window.matchMedia('(min-width: 761px)');
        const totals = document.querySelector('#dashboard .overview-grid');
        const sidebarActivity = document.getElementById('sidebarActivity');
        const progress = document.getElementById('tool-progress');
        const placeTotals = () => {
            if (desktop.matches) sidebarActivity.append(totals);
            else progress.append(totals);
        };
        placeTotals();
        desktop.addEventListener('change', placeTotals);
        for (const button of document.querySelectorAll('.library-switch button')) {
            button.addEventListener('click', () => {
                const currentTab = button.closest('.tab-pane').id;
                if (currentTab === button.dataset.openTab) return;
                const fromVideos = currentTab === 'videos';
                const videos = document.getElementById('videoSubjectFilter');
                const files = document.getElementById('filesSubjectFilter');
                const target = fromVideos ? files : videos;
                target.value = (fromVideos ? videos : files).value;
                target.dispatchEvent(new Event('change'));
            });
        }
        const pageInput = document.getElementById('pdfPage');
        const navigatePage = async page => {
            const state = this.documentState;
            if (!state?.ready) return;
            const message = document.getElementById('pdfNavigationStatus');
            message.textContent = '';
            try {
                await this.showPage(page);
            } catch {
                if (this.documentState !== state) return;
                state.ready = true;
                pageInput.value = state.page;
                message.textContent = PortalUI.text('pdfPageFailed');
            }
        };
        pageInput.onchange = () => navigatePage(Number(pageInput.value));
        document.getElementById('pdfPrevious').onclick = () => navigatePage(this.documentState?.page - 1);
        document.getElementById('pdfNext').onclick = () => navigatePage(this.documentState?.page + 1);
        document.getElementById('pdfViewport').onscroll = () => this.savePage();
        window.addEventListener('pagehide', () => this.savePage());
        document.getElementById('filesSubjectFilter').onchange = () => FilesManager.render();
        document.getElementById('examsSubjectFilter').onchange = () => PortalUI.renderExams();
        document.getElementById('resumeAction').onclick = () => this.resume();
        document.getElementById('subjectShelf').onclick = event => {
            const button = event.target.closest('[data-resource]');
            if (!button) return;
            const tab = button.dataset.resource;
            const search = document.getElementById(tab + 'Search');
            if (search) search.value = '';
            const filter = document.getElementById(tab === 'videos' ? 'videoSubjectFilter' : tab + 'SubjectFilter');
            filter.value = button.closest('[data-subject]').dataset.subject;
            filter.dispatchEvent(new Event('change'));
            this.openTab(tab);
        };
    },

    selectTool(id) {
        if (id === 'tool-progress') window.studyTools?.renderFocusLeaderboard();
        for (const button of document.querySelectorAll('[data-study-tool]')) {
            const active = button.dataset.studyTool === id;
            button.setAttribute('aria-pressed', String(active));
            button.setAttribute('aria-controls', button.dataset.studyTool);
            document.getElementById(button.dataset.studyTool).hidden = !active;
        }
        window.studyTools?.renderSessionReturn();
    },

    openTab(tab) {
        document.querySelector('.tab-btn[data-tab="' + tab + '"]').click();
        window.scrollTo(0, 0);
    },

    planButton(kind, id, title) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-secondary plan-resource';
        button.textContent = PortalUI.text('planResource');
        button.setAttribute('aria-label', button.textContent + ' · ' + title);
        button.onclick = () => window.studyTools.planResource({ kind, id: String(id), title });
        return button;
    },

    savedResources() {
        const saved = PortalUI.storage.get('savedStudyResources', []);
        return Array.isArray(saved) ? saved.filter(item => item && (item.kind === 'video' || item.kind === 'file')) : [];
    },

    saveButton(kind, id, title) {
        const resource = { kind, id: String(id), title };
        const match = item => item.kind === kind && item.id === resource.id;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-secondary save-study-resource';
        button.dataset.resourceKind = kind;
        button.dataset.resourceId = resource.id;
        const update = (control, saved) => {
            control.textContent = PortalUI.text(saved ? 'removeSavedResource' : 'saveStudyResource');
            control.setAttribute('aria-label', `${control.textContent} · ${title}`);
        };
        update(button, this.savedResources().some(match));
        button.onclick = () => {
            const saved = this.savedResources();
            const hasResource = saved.some(match);
            const next = hasResource ? saved.filter(item => !match(item)) : [resource, ...saved];
            if (!PortalUI.storage.set('savedStudyResources', next)) {
                window.alert(PortalUI.text('savedResourceFailed'));
                return;
            }
            update(button, !hasResource);
            for (const control of document.querySelectorAll('.save-study-resource')) {
                if (control.dataset.resourceKind === kind && control.dataset.resourceId === resource.id) {
                    update(control, !hasResource);
                }
            }
            if (button.closest('#savedResourceList')) {
                this.renderSavedResources();
                document.querySelector('#homeSavedResources summary').focus();
            }
        };
        return button;
    },

    renderSavedResources() {
        const list = document.getElementById('savedResourceList');
        const saved = this.savedResources();
        list.replaceChildren();
        if (!saved.length) list.textContent = PortalUI.text('noSavedResources');
        for (const resource of saved) {
            const item = resource.kind === 'video' ? this.findVideo(resource) : this.findFile(resource);
            const title = item?.title || item?.name || resource.title;
            const row = document.createElement('div');
            row.className = 'study-task-row';
            const name = document.createElement('strong');
            name.textContent = title;
            const actions = document.createElement('div');
            actions.className = 'focus-actions';
            if (item) {
                const open = document.createElement('button');
                open.type = 'button';
                open.className = 'btn btn-secondary';
                open.textContent = PortalUI.text('openStudyResource');
                open.onclick = () => this.openTaskResource(resource);
                actions.append(open, this.planButton(resource.kind, resource.id, title));
            }
            actions.append(this.saveButton(resource.kind, resource.id, title));
            row.append(name, actions);
            list.append(row);
        }
    },

    openTaskResource(source, { stayOnStep = false } = {}) {
        if (source.kind === 'deck') return window.studyTools.openTaskDeck(source.id);
        if (source.kind === 'note') {
            const note = window.videoNotes?.getNotes().find(item => item.id === source.id);
            if (!note?.video?.videoId) return false;
            const video = this.findVideo({ id: note.video.videoId }) || note.video;
            PortalUI.openVideo(video, note.seconds ?? undefined);
            return true;
        }
        if (source.kind === 'video') {
            const video = this.findVideo(source);
            if (!video) return false;
            if (!stayOnStep) this.openTab('videos');
            PortalUI.openVideo(video);
            return true;
        }
        if (source.kind === 'file') {
            const file = this.findFile(source);
            if (!file) return false;
            if (!stayOnStep) this.openTab('files');
            FilesManager.openFile(file);
            return true;
        }
        if (source.kind !== 'exam') return false;
        const exam = PortalUI.exams.find(item => String(item.id) === source.id);
        if (!exam) return false;
        document.getElementById('examsSubjectFilter').value = 'all';
        PortalUI.renderExams();
        this.openTab('exams');
        const card = document.querySelector('[data-exam-index="' + PortalUI.exams.indexOf(exam) + '"]');
        card?.querySelector('button')?.focus();
        card?.scrollIntoView({ block: 'center' });
        return true;
    },

    remember(activity) {
        PortalUI.storage.set('lastStudy', activity);
    },

    allFiles() {
        return Object.entries(FilesManager.files || {}).flatMap(([subject, entries]) =>
            entries.map(file => ({ ...file, subject })));
    },

    findVideo(activity) {
        return PortalUI.videos.find(video => video.videoId === activity.id);
    },

    findFile(activity) {
        return this.allFiles().find(file => (file.objectPath || file.url) === activity.id);
    },

    examDraft() {
        const storage = PortalUI.storage;
        const draft = storage.get('examDraft', storage.get('lastStudy', null));
        if (draft?.kind === 'exam' && draft.quiz?.questions?.[draft.index] &&
            Array.isArray(draft.answers) && draft.answers.length === draft.quiz.questions.length) return draft;
        return null;
    },

    draftFor(quiz, draft = this.examDraft()) {
        if (!draft) return null;
        const saved = draft.quiz;
        const matches = saved.id && quiz.id ? saved.id === quiz.id : saved.title === quiz.title;
        return matches && JSON.stringify(saved.questions) === JSON.stringify(quiz.questions) ? draft : null;
    },

    searchText(value) {
        return value.normalize('NFKC').toLocaleLowerCase()
            .replace(/[ً-ٰٟـ]/g, '')
            .replace(/[أإآٱ]/g, 'ا').trim();
    },

    activity() {
        const saved = PortalUI.storage.get('lastStudy', null);
        if (saved?.kind === 'video' && this.findVideo(saved)) return saved;
        if (saved?.kind === 'file' && this.findFile(saved)) return saved;
        return this.examDraft();
    },

    render() {
        if (!PortalUI.storage) return;
        this.renderSavedResources();
        const shelf = document.getElementById('subjectShelf');
        const subjects = PortalUI.storage.get('subjects', DEFAULT_SUBJECTS);
        shelf.replaceChildren(...subjects.map(subject => {
            const card = document.createElement('article');
            card.className = 'subject-card';
            card.dataset.subject = subject;
            const name = PortalUI.subjectName(subject);
            const jacket = document.createElement('div');
            jacket.className = 'subject-jacket';
            if (DEFAULT_SUBJECTS.includes(subject)) {
                const cover = document.createElement('img');
                cover.src = 'assets/' + subject + '.jpg';
                cover.alt = '';
                jacket.append(cover);
            }
            const title = document.createElement('h3');
            title.textContent = name;
            jacket.append(title);
            card.append(jacket);
            const links = document.createElement('div');
            links.className = 'subject-links';
            for (const tab of ['videos', 'files', 'exams']) {
                const button = document.createElement('button');
                button.type = 'button';
                button.dataset.resource = tab;
                button.textContent = PortalUI.text(tab);
                button.setAttribute('aria-label', name + ' · ' + button.textContent);
                links.append(button);
            }
            card.append(links);
            return card;
        }));
        const fileIds = PortalUI.storage.get('recentStudyFiles', []);
        const files = this.allFiles();
        const recentFiles = fileIds.map(id => files.find(file => (file.objectPath || file.url) === id)).filter(Boolean);
        document.getElementById('recentFilePanel').hidden = !recentFiles.length;
        document.getElementById('homeRecentFiles').replaceChildren(...recentFiles.map(file => {
            const button = document.createElement('button');
            button.className = 'btn btn-secondary';
            button.textContent = file.name;
            button.onclick = () => FilesManager.openFile(file);
            return button;
        }));
        const saved = this.activity();
        let detail = '';
        let action = PortalUI.text('resumeActivity');
        if (saved?.kind === 'video') {
            const video = this.findVideo(saved);
            const seconds = PortalUI.getSavedVideoPosition(PortalUI.videoPositionKey(video));
            detail = PortalUI.subjectName(video.subject);
            if (seconds) action = PortalUI.text('continueAt') + ' ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
        } else if (saved?.kind === 'exam') {
            action = PortalUI.text('continueQuestion') + ' ' + (saved.index + 1) + ' / ' + saved.quiz.questions.length;
        } else if (saved?.kind === 'file') {
            detail = PortalUI.subjectName(this.findFile(saved).subject);
            if (saved.page) action = PortalUI.text('openPage') + ' ' + saved.page;
        }
        document.getElementById('resumeTitle').textContent = saved?.title || PortalUI.text('chooseSubject');
        document.getElementById('resumeDetail').textContent = detail;
        document.getElementById('resumeAction').textContent = action;
        document.querySelector('.resume-panel').hidden = !saved;
        this.renderDeadline();
        this.renderUpdates();
    },

    renderDeadline() {
        const row = document.getElementById('homeDueExam');
        const now = Date.now();
        const limit = now + 7 * 86400000;
        const exam = PortalUI.exams.filter(item => {
            const due = Date.parse(item.dueDate);
            return due >= now && due <= limit;
        }).sort((a, b) => Date.parse(a.dueDate) - Date.parse(b.dueDate))[0];
        row.hidden = !exam;
        if (!exam) return;
        const due = new Intl.DateTimeFormat(document.documentElement.lang, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(exam.dueDate));
        row.textContent = [PortalUI.text('upcomingExams'), exam.title, due].join(' · ');
        row.onclick = () => {
            this.openTab('exams');
            document.getElementById('examsSubjectFilter').value = exam.subject || DEFAULT_SUBJECTS[0];
            PortalUI.renderExams();
            const card = document.querySelector('[data-exam-index="' + PortalUI.exams.indexOf(exam) + '"]');
            card?.querySelector('button')?.focus();
            card?.scrollIntoView({ block: 'center' });
        };
    },

    renderUpdates() {
        if (!PortalUI.storage) return;
        const entries = [];
        const add = (date, title, section, subject, open) => {
            entries.push({ time: Date.parse(date) || 0, title, section, subject, open });
        };
        for (const video of PortalUI.videos || []) {
            add(video.addedAt, video.title, 'videos', video.subject, () => PortalUI.openVideo(video));
        }
        for (const file of this.allFiles()) {
            if (file.url) add(file.addedAt, file.name, 'files', file.subject, () => FilesManager.openFile(file));
        }
        for (const post of PortalUI.announcements || []) {
            add(post.created_at, post.title, 'announcements', null, () => {
                this.openTab('community');
                const article = Array.from(document.querySelectorAll('.announcement-item')).find(item => item.dataset.announcementId === String(post.id));
                if (article) {
                    article.tabIndex = -1;
                    article.focus();
                    article.scrollIntoView({ block: 'center' });
                }
            });
        }
        document.getElementById('homeUpdates').hidden = !entries.length;
        const latest = entries.sort((a, b) => b.time - a.time).slice(0, 3);
        document.getElementById('homeUpdateList').replaceChildren(...latest.map(entry => {
            const button = document.createElement('button');
            button.type = 'button';
            const title = document.createElement('strong');
            title.textContent = entry.title;
            const meta = document.createElement('small');
            meta.textContent = [PortalUI.text(entry.section), PortalUI.subjectName(entry.subject)].filter(Boolean).join(' · ');
            button.append(title, meta);
            button.onclick = entry.open;
            return button;
        }));
    },

    resume() {
        const saved = this.activity();
        if (!saved) {
            document.querySelector('#subjectShelf button')?.focus();
        } else if (saved.kind === 'video') {
            this.openTab('videos');
            PortalUI.openVideo(this.findVideo(saved));
        } else if (saved.kind === 'file') {
            this.openTab('files');
            FilesManager.openFile(this.findFile(saved));
        } else {
            this.openTab('exams');
            const engine = window.quizEngine;
            document.querySelector('.quiz-upload').classList.add('hidden');
            engine.startQuiz(saved.quiz, saved);
        }
    },

    savePage() {
        const state = this.documentState;
        if (!state?.ready || state.scope !== PortalUI.storage.getStoragePrefix()) return;
        const viewport = document.getElementById('pdfViewport');
        const fraction = viewport.scrollTop / Math.max(1, viewport.scrollHeight - viewport.clientHeight);
        this.remember({ ...state.activity, page: state.page, fraction });
    },

    closeDocument() {
        this.savePage();
        const state = this.documentState;
        this.documentState = null;
        state?.request?.abort();
        state?.task?.destroy();
        document.getElementById('pdfNavigationStatus').textContent = '';
        document.getElementById('pdfReader').hidden = true;
        document.getElementById('fileViewer').hidden = false;
    },

    async showPage(number, fraction = 0) {
        const state = this.documentState;
        if (!state?.pdf) return;
        const page = Math.min(state.pdf.numPages, Math.max(1, Math.floor(number) || 1));
        state.ready = false;
        const generation = ++state.generation;
        const source = await state.pdf.getPage(page);
        if (this.documentState !== state || generation !== state.generation) return;
        const viewport = document.getElementById('pdfViewport');
        const original = source.getViewport({ scale: 1 });
        const width = Math.min(1600, Math.max(480, viewport.clientWidth * Math.min(devicePixelRatio, 2)));
        const scaled = source.getViewport({ scale: width / original.width });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(scaled.width);
        canvas.height = Math.ceil(scaled.height);
        await source.render({ canvasContext: canvas.getContext('2d'), viewport: scaled }).promise;
        if (this.documentState !== state || generation !== state.generation) return;
        state.page = page;
        viewport.replaceChildren(canvas);
        viewport.scrollTop = fraction * Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        document.getElementById('pdfPage').value = page;
        document.getElementById('pdfPrevious').disabled = page === 1;
        document.getElementById('pdfNext').disabled = page === state.pdf.numPages;
        state.ready = true;
        this.savePage();
    },

    async openDocument(file, viewer, url) {
        this.closeDocument();
        const id = file.objectPath || file.url;
        const recent = PortalUI.storage.get('recentStudyFiles', []);
        PortalUI.storage.set('recentStudyFiles', [id, ...recent.filter(key => key !== id)].slice(0, 3));
        const previous = this.activity();
        const offset = previous?.id === id ? previous.offset || 0 : 0;
        const activity = { kind: 'file', id, title: file.name, offset };
        const storageScope = PortalUI.storage.getStoragePrefix();
        if (FilesManager.fileExtension(file) === 'pdf') {
            const state = { activity, scope: storageScope, generation: 0 };
            this.documentState = state;
            const saved = previous?.id === id ? previous : activity;
            this.remember(saved);
            try {
                const pdfjs = await import('./assets/pdfjs/pdf.min.mjs');
                if (this.documentState !== state) return;
                pdfjs.GlobalWorkerOptions.workerSrc = new URL('assets/pdfjs/pdf.worker.min.mjs', document.baseURI).href;
                state.request = new AbortController();
                const response = await fetch(url.href, { signal: state.request.signal });
                if (!response.ok) throw new Error('PDF unavailable');
                const data = await response.arrayBuffer();
                if (this.documentState !== state) return;
                state.task = pdfjs.getDocument({ data, isEvalSupported: false });
                state.pdf = await state.task.promise;
                if (this.documentState !== state) return;
                viewer.hidden = true;
                document.getElementById('pdfReader').hidden = false;
                document.getElementById('pdfOriginal').href = url.href;
                document.getElementById('pdfPage').max = state.pdf.numPages;
                document.getElementById('pdfTotal').textContent = '/ ' + state.pdf.numPages;
                await this.showPage(saved.page || 1, saved.fraction || 0);
                return;
            } catch {
                if (this.documentState !== state) return;
                this.closeDocument();
                if (saved.page) url.hash = 'page=' + saved.page;
            }
        } else this.remember(activity);
        viewer.onload = () => {
            if (viewer.getAttribute('src') === 'about:blank') return;
            if (url.origin !== location.origin) return;
            try {
                const frame = viewer.contentWindow;
                frame.scrollTo(0, offset);
                frame.addEventListener('scroll', () => {
                    if (storageScope === PortalUI.storage.getStoragePrefix()) {
                        this.remember({ ...activity, offset: frame.scrollY });
                    }
                }, { passive: true });
            } catch { /* Browser-managed previews can isolate their scroll position. */ }
        };
        viewer.src = url.href;
    }
};
