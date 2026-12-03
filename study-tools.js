window.StudyImages = {
    isValid(source) {
        return typeof source === 'string' && source.length <= 150000
            && /^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/]+=*$/i.test(source);
    },

    async read(file) {
        if (!file) return null;
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 12000000) {
            throw new Error(PortalUI.text('imageAttachmentError'));
        }
        const url = URL.createObjectURL(file);
        try {
            const image = new Image();
            image.src = url;
            await image.decode();
            const canvas = document.createElement('canvas');
            const scale = Math.min(1, 1100 / Math.max(image.width, image.height));
            canvas.width = Math.max(1, Math.round(image.width * scale));
            canvas.height = Math.max(1, Math.round(image.height * scale));
            canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
            for (const quality of [.85, .65, .45, .25]) {
                const source = canvas.toDataURL('image/webp', quality);
                if (this.isValid(source)) return source;
            }
            throw new Error('Image too large');
        } catch {
            throw new Error(PortalUI.text('imageAttachmentError'));
        } finally {
            URL.revokeObjectURL(url);
        }
    },

    render(container, source, alt = '') {
        const oldImage = container.querySelector('.study-attachment');
        oldImage?.remove();
        if (!this.isValid(source)) return;
        const image = document.createElement('img');
        image.className = 'study-attachment';
        image.src = source;
        image.alt = alt;
        container.appendChild(image);
    }
};

window.StudyToolsManager = class StudyToolsManager {
    constructor(storage) {
        this.storage = storage;
        const storedSettings = storage.get('focusSettings', {});
        const savedSettings = storedSettings && typeof storedSettings === 'object' ? storedSettings : {};
        this.settings = {
            workMinutes: Number.isInteger(savedSettings.workMinutes)
                && savedSettings.workMinutes >= 1 && savedSettings.workMinutes <= 180
                ? savedSettings.workMinutes : 25,
            restMinutes: Number.isInteger(savedSettings.restMinutes)
                && savedSettings.restMinutes >= 1 && savedSettings.restMinutes <= 60
                ? savedSettings.restMinutes : 5,
            promptInterval: Number.isInteger(savedSettings.promptInterval)
                && savedSettings.promptInterval >= 1 && savedSettings.promptInterval <= 180
                ? savedSettings.promptInterval : 15
        };
        this.isRunning = false;
        this.isWorkSession = true;
        this.timeRemaining = this.settings.workMinutes * 60;
        this.focusSeconds = 0;
        this.nextPromptAt = this.settings.promptInterval * 60;
        this.pendingPrompt = false;
        this.dirtyForms = new Set();
        this.promptCard = null;
        this.resumeAfterPrompt = false;
        this.timer = null;
        this.bindEvents();
        this.bindSession();
        this.reloadTasks();
        this.reloadDecks();
        this.renderFocusSettings();
        this.updateTimerDisplay();
        this.renderProgress();
    }

    text(key, values = {}) {
        return window.PortalUI.text(key, values);
    }

    makeId() {
        return window.crypto?.randomUUID?.()
            || `study-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }

    reloadTasks() {
        this.tasks = this.storage.get('studyTasks', []);
        this.tasks = Array.isArray(this.tasks)
            ? this.tasks.filter(task => task && typeof task.title === 'string') : [];
        const saved = this.storage.get('studySession');
        this.session = Array.isArray(saved?.steps) && Number.isInteger(saved.index) &&
            saved.index >= 0 && saved.steps[saved.index]?.title ? saved : null;
        this.sessionSelection = [];
        document.getElementById('studySessionStatus').textContent = '';
        this.taskSource = null;
        document.getElementById('studyTaskForm').reset();
        this.renderTasks();
    }

    saveSession(session) {
        if (!this.storage.set('studySession', session)) {
            document.getElementById('studySessionStatus').textContent = this.text('sessionSaveFailed');
            return false;
        }
        this.session = session;
        this.sessionSelection = [];
        this.renderSession();
        return true;
    }

    renderSession() {
        const form = document.getElementById('studySessionForm');
        const step = this.session?.steps[this.session.index];
        const current = step && (this.tasks.find(task => task.id === step.id) || step);
        form.hidden = Boolean(current);
        document.getElementById('studySessionStep').hidden = !current;

        const home = document.getElementById('homeStudySession');
        home.hidden = !current;
        if (current) {
            const progress = this.text('sessionStep', { step: this.session.index + 1, total: this.session.steps.length });
            document.getElementById('studySessionProgress').textContent = progress;
            document.getElementById('studySessionTask').textContent = current.title;
            document.getElementById('studySessionOpen').hidden = !current.source;
            home.textContent = [this.text('resumeSession'), progress, current.title].join(' · ');
            return;
        }

        const tasks = this.tasks.filter(task => !task.completed);
        this.sessionSelection = this.sessionSelection.filter(id => tasks.some(task => task.id === id));
        const choices = document.getElementById('studySessionChoices');
        choices.replaceChildren();
        if (!tasks.length) choices.textContent = this.text('noTasks');
        for (const task of tasks) {
            const label = document.createElement('label');
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.value = task.id;
            box.checked = this.sessionSelection.includes(task.id);
            label.append(box, document.createTextNode(task.title));
            choices.append(label);
        }
        document.getElementById('studySessionStart').disabled = !this.sessionSelection.length;
    }

    bindSession() {
        const status = document.getElementById('studySessionStatus');
        document.getElementById('studySessionChoices').addEventListener('change', event => {
            const box = event.target;
            if (box.checked) this.sessionSelection.push(box.value);
            else this.sessionSelection = this.sessionSelection.filter(id => id !== box.value);
            document.getElementById('studySessionStart').disabled = !this.sessionSelection.length;
        });
        document.getElementById('studySessionForm').addEventListener('submit', event => {
            event.preventDefault();
            const steps = this.sessionSelection.map(id => this.tasks.find(task => task.id === id)).filter(Boolean);
            if (!steps.length || this.session) return;
            status.textContent = '';
            if (this.saveSession({ steps, index: 0 })) document.getElementById('studySessionTitle').focus();
        });
        document.getElementById('homeStudySession').onclick = () => {
            StudyHome.openTab('tools');
            StudyHome.selectTool('tool-tasks');
            document.getElementById('studySessionTitle').focus();
        };
        document.getElementById('studySessionOpen').onclick = () => {
            const step = this.session?.steps[this.session.index];
            if (step?.source && !StudyHome.openTaskResource(step.source)) {
                status.textContent = this.text('taskResourceUnavailable');
            }
        };
        document.getElementById('studySessionDone').onclick = () => {
            if (!this.session) return;
            const { steps, index } = this.session;
            const tasks = this.tasks.map(task => task.id === steps[index].id ? { ...task, completed: true } : task);
            if (!this.storage.set('studyTasks', tasks)) {
                status.textContent = this.text('taskSaveFailed');
                return;
            }
            this.tasks = tasks;
            const next = index + 1 < steps.length ? { steps, index: index + 1 } : null;
            if (!this.saveSession(next)) {
                this.renderTasks();
                return;
            }
            status.textContent = next ? '' : this.text('sessionCompleted');
            this.renderTasks();
            document.getElementById('studySessionTitle').focus();
        };
        document.getElementById('studySessionEnd').onclick = () => {
            if (window.confirm(this.text('confirmEndSession')) && this.saveSession(null)) {
                status.textContent = '';
                document.getElementById('studySessionTitle').focus();
            }
        };
    }

    planResource(resource) {
        StudyHome.openTab('tools');
        StudyHome.selectTool('tool-tasks');
        const existing = this.tasks.find(task => !task.completed &&
            task.source?.kind === resource.kind && task.source.id === resource.id);
        if (existing) {
            const row = [...document.querySelectorAll('#studyTaskList [data-task-action="open"]')]
                .find(button => button.dataset.taskId === existing.id);
            row?.focus();
            return;
        }

        document.getElementById('studyTaskForm').reset();
        this.taskSource = { kind: resource.kind, id: resource.id };
        document.getElementById('studyTaskCancel').hidden = false;
        const title = document.getElementById('studyTaskTitle');
        title.value = resource.title.slice(0, title.maxLength);
        title.focus();
    }

    reloadDecks(scopeChanged = false) {
        const decks = this.storage.get('flashcardDecks', []);
        this.decks = Array.isArray(decks)
            ? decks.filter(deck => deck && typeof deck.title === 'string')
                .map(deck => ({ ...deck, cards: Array.isArray(deck.cards) ? deck.cards : [] }))
            : [];
        this.selectedDeckId = this.storage.get('selectedFlashcardDeck', '') || this.decks[0]?.id || '';
        if (scopeChanged) {
            document.getElementById('flashcardDeckForm').reset();
            document.getElementById('flashcardForm').reset();
            this.clearNoteDraft();
            const prompt = document.getElementById('flashcardPrompt');
            if (prompt.open) prompt.close();
            this.promptCard = null;
            this.resumeAfterPrompt = false;
        }
        this.renderDecks();
    }

    prepareNoteFlashcard(note) {
        const form = document.getElementById('flashcardForm');
        if (form.querySelector('[type="submit"]').disabled) return;
        document.getElementById('closeVideoModal').click();
        document.querySelector('.tab-btn[data-tab="tools"]').click();
        StudyHome.selectTool('tool-cards');
        form.reset();
        this.noteDraft = { image: note.image, videoId: note.video.videoId, seconds: note.seconds };
        document.getElementById('flashcardBack').value = note.text || '';
        document.getElementById('flashcardBack').maxLength = 3000;
        document.getElementById('flashcardNoteDraft').classList.remove('hidden');
        StudyImages.render(document.getElementById('flashcardNoteImage'), note.image, this.text('backImage'));
        const deckSelect = document.getElementById('flashcardDeckSelect');
        deckSelect.value = this.selectedDeckId;
        const field = document.getElementById(this.decks.length ? 'flashcardFront' : 'flashcardDeckName');
        field.focus();
        field.scrollIntoView({ block: 'center' });
    }

    clearNoteDraft() {
        this.noteDraft = null;
        document.getElementById('flashcardBack').maxLength = 1000;
        document.getElementById('flashcardNoteDraft').classList.add('hidden');
        document.getElementById('flashcardNoteImage').replaceChildren();
    }

    addFlashcardSource(container, source) {
        if (!source || !/^[a-z0-9_-]{11}$/i.test(source.videoId)) return;
        const link = document.createElement('a');
        const url = new URL('https://www.youtube.com/watch');
        url.searchParams.set('v', source.videoId);
        if (Number.isFinite(source.seconds) && source.seconds >= 0) {
            url.searchParams.set('t', String(source.seconds));
        }
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = this.text(Number.isFinite(source.seconds) ? 'watchFlashcardMoment' : 'openNoteVideo');
        container.appendChild(link);
    }

    saveDecks() {
        if (this.storage.set('flashcardDecks', this.decks)) return true;
        this.reloadDecks();
        window.PortalUI.showFormMessage(
            document.getElementById('toolFeedback'), this.text('cardSaveFailed'), 'error'
        );
        return false;
    }

    bindEvents() {
        document.getElementById('cancelFlashcardNote').addEventListener('click', () => {
            const form = document.getElementById('flashcardForm');
            if (form.querySelector('[type="submit"]').disabled) return;
            form.reset();
            document.getElementById('flashcardDeckSelect').value = this.selectedDeckId;
            this.clearNoteDraft();
        });
        document.getElementById('studyTaskForm').addEventListener('submit', event => {
            event.preventDefault();
            const title = document.getElementById('studyTaskTitle').value;
            if (!title.trim()) return;
            const scheduledAt = document.getElementById('studyTaskDate').value;
            const existing = this.tasks.find(task => task.id === this.editingTaskId);
            if (this.editingTaskId && !existing) {
                document.getElementById('studyTaskStatus').textContent = this.text('taskSaveFailed');
                return;
            }
            const task = {
                ...(existing || { id: this.makeId(), completed: false }),
                title: title.trim(),
                scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null
            };
            if (this.taskSource) task.source = this.taskSource;
            const tasks = existing ? this.tasks.map(item => item.id === existing.id ? task : item) : [task, ...this.tasks];
            const message = document.getElementById('studyTaskStatus');
            if (!this.storage.set('studyTasks', tasks)) {
                message.textContent = this.text('taskSaveFailed');
                return;
            }
            this.tasks = tasks;
            this.taskSource = null;
            message.textContent = this.text(existing ? 'taskUpdated' : 'taskSaved');
            event.currentTarget.reset();
            this.renderTasks();
        });
        document.getElementById('studyTaskForm').addEventListener('reset', () => {
            this.taskSource = null;
            this.editingTaskId = null;
            document.getElementById('studyTaskCancel').hidden = true;
            document.getElementById('studyTaskSubmit').dataset.i18n = 'addTask';
            document.getElementById('studyTaskSubmit').textContent = this.text('addTask');
        });
        document.getElementById('studyTaskLists').addEventListener('click', event => {
            const button = event.target.closest('button[data-task-action]');
            if (!button) return;
            const task = this.tasks.find(item => item.id === button.dataset.taskId);
            if (!task) return;
            if (button.dataset.taskAction === 'open') {
                if (!StudyHome.openTaskResource(task.source)) {
                    document.getElementById('studyTaskStatus').textContent = this.text('taskResourceUnavailable');
                }
                return;
            }
            if (button.dataset.taskAction === 'edit') {
                this.editTask(task);
                return;
            }
            const tasks = button.dataset.taskAction === 'toggle'
                ? this.tasks.map(item => item.id === task.id ? { ...item, completed: !item.completed } : item)
                : this.tasks.filter(item => item.id !== task.id);
            if (!this.storage.set('studyTasks', tasks)) {
                document.getElementById('studyTaskStatus').textContent = this.text('taskSaveFailed');
                return;
            }
            if (this.editingTaskId === task.id && button.dataset.taskAction === 'delete') {
                document.getElementById('studyTaskForm').reset();
            }
            this.tasks = tasks;
            this.renderTasks();
        });
        document.getElementById('focusStart').addEventListener('click', () => this.startTimer());
        document.getElementById('focusPause').addEventListener('click', () => this.pauseTimer());
        document.getElementById('focusReset').addEventListener('click', () => this.resetTimer());
        document.getElementById('focusSettingsForm').addEventListener('submit', event => {
            event.preventDefault();
            this.saveFocusSettings();
        });
        document.getElementById('flashcardDeckForm').addEventListener('submit', event => {
            event.preventDefault();
            const name = document.getElementById('flashcardDeckName').value;
            if (!name.trim()) return;
            const deck = { id: this.makeId(), title: name, cards: [] };
            this.decks.unshift(deck);
            this.selectedDeckId = deck.id;
            if (!this.saveDecks()) return;
            this.storage.set('selectedFlashcardDeck', deck.id);
            event.currentTarget.reset();
            this.renderDecks();
        });
        document.getElementById('flashcardDeckSelect').addEventListener('change', event => {
            this.selectedDeckId = event.currentTarget.value;
            this.storage.set('selectedFlashcardDeck', this.selectedDeckId);
            this.renderCards();
        });
        document.getElementById('flashcardForm').addEventListener('submit', async event => {
            event.preventDefault();
            const deck = this.decks.find(item => item.id === this.selectedDeckId);
            if (!deck) return;
            const front = document.getElementById('flashcardFront').value;
            const back = document.getElementById('flashcardBack').value;
            const form = event.currentTarget;
            const submit = form.querySelector('[type="submit"]');
            if (submit.disabled) return;
            submit.disabled = true;
            let images;
            const scope = this.storage.getStoragePrefix();
            const noteDraft = this.noteDraft;
            try {
                images = await Promise.all([
                    StudyImages.read(document.getElementById('flashcardFrontImage').files[0]),
                    StudyImages.read(document.getElementById('flashcardBackImage').files[0])
                ]);
            } catch (error) {
                PortalUI.showFormMessage(document.getElementById('toolFeedback'), error.message, 'error');
                return;
            } finally {
                submit.disabled = false;
            }
            if (scope !== this.storage.getStoragePrefix()) return;
            const [frontImage, uploadedBackImage] = images;
            const backImage = uploadedBackImage || noteDraft?.image;
            const videoSource = noteDraft && { videoId: noteDraft.videoId, seconds: noteDraft.seconds };
            const currentDeck = this.decks.find(item => item.id === deck.id);
            if (!currentDeck || !(front.trim() || frontImage) || !(back.trim() || backImage)) return;
            currentDeck.cards.push({ id: this.makeId(), front, back, frontImage, backImage, videoSource, status: 'review' });
            if (!this.saveDecks()) return;
            form.reset();
            this.clearNoteDraft();
            document.getElementById('flashcardDeckSelect').value = this.selectedDeckId;
            this.renderCards();
            this.checkPendingPrompt();
        });
        document.getElementById('flashcardList').addEventListener('click', event => {
            const button = event.target.closest('button[data-card-action]');
            if (!button) return;
            const card = this.findCard(button.dataset.cardId);
            if (!card) return;
            if (button.dataset.cardAction === 'delete') {
                this.decks = this.decks.map(deck => ({
                    ...deck,
                    cards: deck.cards.filter(item => item.id !== card.id)
                }));
            } else {
                card.status = button.dataset.cardAction === 'known' ? 'known' : 'review';
            }
            if (!this.saveDecks()) return;
            this.renderCards();
        });
        document.getElementById('reviewFlashcards').addEventListener('click', () => this.openRandomCard(false));
        document.getElementById('flashcardPromptReveal').addEventListener('click', () => {
            document.getElementById('flashcardPromptAnswer').classList.remove('hidden');
            document.getElementById('flashcardPromptReveal').classList.add('hidden');
            document.getElementById('flashcardMarkKnown').focus();
        });
        document.getElementById('flashcardMarkKnown').addEventListener('click', () => this.finishPrompt('known'));
        document.getElementById('flashcardMarkReview').addEventListener('click', () => this.finishPrompt('review'));
        document.getElementById('flashcardPrompt').addEventListener('cancel', event => event.preventDefault());
        document.addEventListener('focusout', () => window.setTimeout(() => this.checkPendingPrompt(), 0));
        document.addEventListener('input', event => {
            const form = event.target.closest('form');
            if (form) this.dirtyForms.add(form);
        });
        document.addEventListener('submit', event => this.dirtyForms.delete(event.target));
        document.addEventListener('reset', event => this.dirtyForms.delete(event.target));
    }

    editTask(task) {
        document.getElementById('studyTaskForm').reset();
        this.editingTaskId = task.id;
        const title = document.getElementById('studyTaskTitle');
        title.value = task.title;
        const date = new Date(task.scheduledAt);
        if (task.scheduledAt && Number.isFinite(date.getTime())) {
            const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
            document.getElementById('studyTaskDate').value = local.toISOString().slice(0, 16);
        }
        const submit = document.getElementById('studyTaskSubmit');
        submit.dataset.i18n = 'saveChanges';
        submit.textContent = this.text('saveChanges');
        document.getElementById('studyTaskCancel').hidden = false;
        title.focus();
    }

    renderTasks() {
        this.renderSession();
        const container = document.getElementById('studyTaskList');
        const completedList = document.getElementById('completedStudyTaskList');
        const completedGroup = document.getElementById('completedStudyTasks');
        const completedCount = this.tasks.filter(task => task.completed).length;
        container.replaceChildren();
        completedList.replaceChildren();
        completedGroup.hidden = completedCount === 0;
        if (!completedCount) completedGroup.open = false;
        document.getElementById('completedStudyTasksLabel').textContent = this.text('completedStudyTasks', { count: completedCount });
        if (completedCount === this.tasks.length) {
            const empty = document.createElement('p');
            empty.className = 'empty-inline';
            empty.textContent = this.text(this.tasks.length ? 'noPendingStudyTasks' : 'noTasks');
            container.appendChild(empty);
        }
        this.tasks.forEach(task => {
            const row = document.createElement('div');
            row.className = `study-task-row${task.completed ? ' is-complete' : ''}`;
            const details = document.createElement('div');
            const title = document.createElement('strong');
            title.textContent = task.title;
            details.appendChild(title);
            if (task.scheduledAt) {
                const date = document.createElement('time');
                date.dateTime = task.scheduledAt;
                date.textContent = `${this.text('taskScheduled')}: ${new Intl.DateTimeFormat(
                    this.storage.get('language', 'ar') === 'ar' ? 'ar' : 'en',
                    { dateStyle: 'medium', timeStyle: 'short' }
                ).format(new Date(task.scheduledAt))}`;
                details.appendChild(date);
            }
            const actions = document.createElement('div');
            actions.className = 'focus-actions';
            const controls = [['toggle', task.completed ? 'reopenTask' : 'completeTask'], ['edit', 'editStudyTask'], ['delete', 'deleteTask']];
            if (task.source) controls.unshift(['open', 'openStudyResource']);
            controls
                .forEach(([action, key]) => {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'btn btn-secondary';
                    button.dataset.taskAction = action;
                    button.dataset.taskId = task.id;
                    button.textContent = this.text(key);
                    actions.appendChild(button);
                });
            row.append(details, actions);
            (task.completed ? completedList : container).appendChild(row);
        });
    }

    renderFocusSettings() {
        document.getElementById('focusWorkMinutes').value = this.settings.workMinutes;
        document.getElementById('focusRestMinutes').value = this.settings.restMinutes;
        document.getElementById('flashcardInterval').value = this.settings.promptInterval;
    }

    saveFocusSettings() {
        const workMinutes = Number(document.getElementById('focusWorkMinutes').value);
        const restMinutes = Number(document.getElementById('focusRestMinutes').value);
        const promptInterval = Number(document.getElementById('flashcardInterval').value);
        if (!Number.isInteger(workMinutes) || workMinutes < 1 || workMinutes > 180
            || !Number.isInteger(restMinutes) || restMinutes < 1 || restMinutes > 60
            || !Number.isInteger(promptInterval) || promptInterval < 1 || promptInterval > 180) {
            window.PortalUI.showFormMessage(
                document.getElementById('toolFeedback'),
                this.text('invalidFocusSettings'),
                'error'
            );
            return;
        }
        this.settings = { workMinutes, restMinutes, promptInterval };
        this.storage.set('focusSettings', this.settings);
        this.resetTimer();
        this.renderFocusSettings();
        window.PortalUI.showFormMessage(document.getElementById('toolFeedback'), '', '');
    }

    startTimer() {
        if (this.isRunning) return;
        this.isRunning = true;
        document.getElementById('focusStart').disabled = true;
        document.getElementById('focusPause').disabled = false;
        this.timer = window.setInterval(() => this.tick(), 1000);
    }

    pauseTimer() {
        this.isRunning = false;
        window.clearInterval(this.timer);
        this.timer = null;
        document.getElementById('focusStart').disabled = false;
        document.getElementById('focusPause').disabled = true;
    }

    resetTimer() {
        this.pauseTimer();
        this.isWorkSession = true;
        this.timeRemaining = this.settings.workMinutes * 60;
        this.focusSeconds = 0;
        this.pendingPrompt = false;
        this.nextPromptAt = this.settings.promptInterval * 60;
        this.updateTimerDisplay();
    }

    tick() {
        this.timeRemaining -= 1;
        if (this.isWorkSession) this.focusSeconds += 1;
        if (this.timeRemaining <= 0) this.completeTimerPhase();
        this.updateTimerDisplay();
        this.checkPendingPrompt();
    }

    completeTimerPhase() {
        this.pauseTimer();
        if (this.isWorkSession) {
            this.recordFocusSession();
            this.isWorkSession = false;
            this.timeRemaining = this.settings.restMinutes * 60;
        } else {
            this.isWorkSession = true;
            this.timeRemaining = this.settings.workMinutes * 60;
        }
        this.updateTimerDisplay();
    }

    recordFocusSession() {
        const date = new Date().toISOString().split('T')[0];
        const sessions = this.storage.get('dailySessions', {});
        const current = sessions[date];
        if (typeof current === 'number') sessions[date] += this.settings.workMinutes;
        else if (current && typeof current === 'object') {
            current.Arabic = (Number(current.Arabic) || 0) + this.settings.workMinutes;
        } else sessions[date] = this.settings.workMinutes;
        this.storage.set('dailySessions', sessions);

        const stats = this.storage.get('timerStats', {
            sessionsCompleted: 0,
            totalBreaks: 0,
            totalMinutesStudied: 0
        });
        stats.sessionsCompleted = (Number(stats.sessionsCompleted) || 0) + 1;
        stats.totalMinutesStudied = (Number(stats.totalMinutesStudied) || 0) + this.settings.workMinutes;
        this.storage.set('timerStats', stats);

        const streak = this.storage.get('streakData', {
            currentStreak: 0,
            longestStreak: 0,
            lastDate: null,
            studyDates: []
        });
        if (streak.lastDate !== date) {
            const previous = streak.lastDate ? new Date(`${streak.lastDate}T00:00:00Z`) : null;
            const today = new Date(`${date}T00:00:00Z`);
            const consecutive = previous && (today - previous) / 86400000 === 1;
            streak.currentStreak = consecutive ? (Number(streak.currentStreak) || 0) + 1 : 1;
            streak.longestStreak = Math.max(Number(streak.longestStreak) || 0, streak.currentStreak);
            streak.lastDate = date;
            streak.studyDates = [...new Set([...(streak.studyDates || []), date])];
            this.storage.set('streakData', streak);
        }
        this.renderProgress();
    }

    updateTimerDisplay() {
        const minutes = Math.floor(this.timeRemaining / 60);
        const seconds = this.timeRemaining % 60;
        document.getElementById('focusTimerDisplay').textContent =
            `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
        document.getElementById('focusTimerPhase').textContent =
            this.text(this.isWorkSession ? 'workSession' : 'restSession');
    }

    allCards() {
        return this.decks.flatMap(deck => deck.cards.map(card => ({ ...card, deckId: deck.id })));
    }

    findCard(cardId) {
        for (const deck of this.decks) {
            const card = deck.cards.find(item => item.id === cardId);
            if (card) return card;
        }
        return null;
    }

    renderDecks() {
        const select = document.getElementById('flashcardDeckSelect');
        const previous = this.selectedDeckId || select.value;
        select.replaceChildren();
        if (!this.decks.length) {
            const empty = document.createElement('option');
            empty.value = '';
            empty.textContent = this.text('createDeckFirst');
            select.appendChild(empty);
            select.disabled = true;
            document.getElementById('flashcardForm').querySelectorAll('input, textarea, button')
                .forEach(element => { element.disabled = true; });
            document.getElementById('reviewFlashcards').disabled = true;
        } else {
            this.decks.forEach(deck => {
                const option = document.createElement('option');
                option.value = deck.id;
                option.textContent = deck.title;
                select.appendChild(option);
            });
            this.selectedDeckId = this.decks.some(deck => deck.id === previous) ? previous : this.decks[0].id;
            select.value = this.selectedDeckId;
            select.disabled = false;
            document.getElementById('flashcardForm').querySelectorAll('input, textarea, button')
                .forEach(element => { element.disabled = false; });
            document.getElementById('reviewFlashcards').disabled = !this.allCards().length;
        }
        this.renderCards();
    }

    renderCards() {
        const container = document.getElementById('flashcardList');
        const deck = this.decks.find(item => item.id === this.selectedDeckId);
        const cards = deck?.cards || [];
        document.getElementById('flashcardCount').textContent =
            this.text('flashcardCount', { count: String(cards.length) });
        container.replaceChildren();
        if (!cards.length) {
            const empty = document.createElement('p');
            empty.className = 'empty-inline';
            empty.textContent = this.text('noFlashcards');
            container.appendChild(empty);
            document.getElementById('reviewFlashcards').disabled = !this.allCards().length;
            return;
        }
        cards.forEach(card => {
            const row = document.createElement('article');
            row.className = 'flashcard-row';
            const details = document.createElement('div');
            details.className = 'flashcard-content';
            const questionSide = document.createElement('div');
            questionSide.className = 'flashcard-side';
            const questionLabel = document.createElement('span');
            questionLabel.className = 'flashcard-side-label';
            questionLabel.textContent = this.text('questionSide');
            const front = document.createElement('strong');
            front.textContent = card.front;
            questionSide.append(questionLabel, front);
            StudyImages.render(questionSide, card.frontImage, this.text('frontImage'));
            const answerSide = document.createElement('div');
            answerSide.className = 'flashcard-side';
            const answerLabel = document.createElement('span');
            answerLabel.className = 'flashcard-side-label';
            answerLabel.textContent = this.text('answerSide');
            const back = document.createElement('p');
            back.textContent = card.back;
            answerSide.append(answerLabel, back);
            StudyImages.render(answerSide, card.backImage, this.text('backImage'));
            this.addFlashcardSource(answerSide, card.videoSource);
            const status = document.createElement('small');
            status.className = 'flashcard-status';
            status.textContent = this.text(card.status === 'known' ? 'known' : 'needsReviewStatus');
            details.append(questionSide, answerSide, status);
            const actions = document.createElement('div');
            actions.className = 'focus-actions';
            [['known', 'markKnown'], ['review', 'needsReview'], ['delete', 'deleteTask']]
                .forEach(([action, key]) => {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'btn btn-secondary';
                    button.dataset.cardAction = action;
                    button.dataset.cardId = card.id;
                    button.textContent = this.text(key);
                    actions.appendChild(button);
                });
            row.append(details, actions);
            container.appendChild(row);
        });
        document.getElementById('reviewFlashcards').disabled = !this.allCards().length;
    }

    async renderFocusLeaderboard(optIn) {
        const status = document.getElementById('focusLeaderboardStatus');
        const button = document.getElementById('focusLeaderboardJoin');
        const list = document.getElementById('focusLeaderboardList');
        const backend = window.PortalBackend;
        const userId = backend?.user?.id;
        const generation = this.leaderboardGeneration = (this.leaderboardGeneration || 0) + 1;
        const isCurrent = () => generation === this.leaderboardGeneration && userId === backend?.user?.id;
        button.hidden = true;
        list.replaceChildren();
        if (!userId) {
            status.textContent = this.text('focusLeaderboardSignIn');
            return;
        }

        status.textContent = this.text('focusLeaderboardLoading');
        try {
            if (typeof optIn === 'boolean') {
                const { error } = await backend.client.rpc('set_focus_leaderboard_membership', { p_join: optIn });
                if (error) throw error;
                if (!isCurrent()) return;
            }
            const { data, error } = await backend.client.rpc('get_focus_leaderboard');
            if (error) throw error;
            if (!isCurrent()) return;
            button.textContent = this.text(data.joined ? 'focusLeaderboardLeave' : 'focusLeaderboardJoin');
            button.onclick = () => this.renderFocusLeaderboard(!data.joined);
            button.hidden = false;
            status.textContent = data.rows.length ? '' : this.text('focusLeaderboardEmpty');
            if (data.my_place && !data.rows.some(entry => entry.mine)) {
                status.textContent = this.text('focusLeaderboardMyRank', {
                    place: data.my_place, minutes: data.my_minutes
                });
            }
            for (const entry of data.rows) {
                const row = document.createElement('li');
                const name = document.createElement('span');
                if (Number.isInteger(entry.place)) row.value = entry.place;
                const displayName = entry.display_name || this.text('focusLeaderboardLearner');
                name.textContent = entry.mine ? displayName + ' (' + this.text('focusLeaderboardYou') + ')' : displayName;
                const score = document.createElement('strong');
                score.textContent = this.text('focusLeaderboardMinutes', { minutes: entry.minutes });
                row.append(name, score);
                list.append(row);
            }
        } catch {
            if (!isCurrent()) return;
            status.textContent = this.text('focusLeaderboardFailed');
            button.textContent = this.text('focusLeaderboardRetry');
            button.onclick = () => this.renderFocusLeaderboard();
            button.hidden = false;
        }
    }

    renderProgress() {
        const sessions = this.storage.get('dailySessions', {});
        const totalMinutes = Object.values(sessions).reduce((total, entry) => {
            if (typeof entry === 'number') return total + (Number.isFinite(entry) ? entry : 0);
            if (!entry || typeof entry !== 'object') return total;
            return total + Object.values(entry).reduce((sum, minutes) =>
                sum + (Number.isFinite(Number(minutes)) ? Number(minutes) : 0), 0);
        }, 0);
        document.getElementById('toolsStudyTime').textContent = String(Math.round(totalMinutes));
        const stats = this.storage.get('timerStats', {});
        document.getElementById('toolsFocusSessions').textContent =
            String(Number(stats.sessionsCompleted) || 0);
        const streak = this.storage.get('streakData', {});
        const today = new Date();
        const lastStudyDate = streak.lastDate ? new Date(`${streak.lastDate}T00:00:00Z`) : null;
        const todayUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
        const daysSinceStudy = lastStudyDate ? (todayUtc - lastStudyDate) / 86400000 : Infinity;
        document.getElementById('toolsStudyStreak').textContent =
            String(daysSinceStudy <= 1 ? Number(streak.currentStreak) || 0 : 0);
    }

    isSafeCheckpoint() {
        if (!document.getElementById('quizSession').classList.contains('hidden')) return false;
        if (document.querySelector('.chat-edit-form')) return false;
        if (document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')) return false;
        return ![...this.dirtyForms].some(form => form.isConnected);
    }

    checkPendingPrompt() {
        if (!this.allCards().length) return;
        if (this.focusSeconds >= this.nextPromptAt) this.pendingPrompt = true;
        if (this.pendingPrompt && !document.getElementById('flashcardPrompt').open
            && this.isSafeCheckpoint()) this.openRandomCard(true);
    }

    openRandomCard(isScheduled) {
        const cards = this.allCards();
        if (!cards.length) return;
        if (!this.isSafeCheckpoint()) {
            window.PortalUI.showFormMessage(
                document.getElementById('toolFeedback'),
                this.text('safeCheckpointDeferred'),
                'error'
            );
            return;
        }
        const card = cards[Math.floor(Math.random() * cards.length)];
        this.promptCard = { id: card.id, isScheduled };
        this.resumeAfterPrompt = this.isRunning;
        if (this.isRunning) this.pauseTimer();
        document.getElementById('flashcardPromptFront').textContent = card.front;
        document.getElementById('flashcardPromptBack').textContent = card.back;
        const source = document.getElementById('flashcardPromptSource');
        source.replaceChildren();
        this.addFlashcardSource(source, card.videoSource);
        StudyImages.render(document.querySelector('.flashcard-prompt-question'), card.frontImage, this.text('frontImage'));
        StudyImages.render(document.querySelector('.flashcard-prompt-response'), card.backImage, this.text('backImage'));
        document.getElementById('flashcardPromptAnswer').classList.add('hidden');
        document.getElementById('flashcardPromptReveal').classList.remove('hidden');
        document.getElementById('flashcardPrompt').showModal();
        document.getElementById('flashcardPromptReveal').focus();
    }

    finishPrompt(status) {
        if (!this.promptCard) return;
        const card = this.findCard(this.promptCard.id);
        if (card) {
            card.status = status;
            if (!this.saveDecks()) return;
        }
        const isScheduled = this.promptCard.isScheduled;
        this.promptCard = null;
        if (isScheduled) {
            this.pendingPrompt = false;
            this.nextPromptAt = this.focusSeconds + this.settings.promptInterval * 60;
        }
        document.getElementById('flashcardPrompt').close();
        this.renderCards();
        window.PortalUI.showFormMessage(document.getElementById('toolFeedback'), '', '');
        if (this.resumeAfterPrompt) this.startTimer();
        this.resumeAfterPrompt = false;
    }

    refreshLanguage() {
        this.renderTasks();
        this.renderDecks();
        this.updateTimerDisplay();
        this.renderProgress();
    }
};
