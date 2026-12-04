const DEFAULT_SUBJECTS = ['Arabic', 'English', 'History'];

// ============================================================================
// SUBJECTS MANAGER - Handles subject CRUD and UI
// ============================================================================
class SubjectsManager {
    constructor(storage) {
        this.storage = storage;
        this.subjects = this.loadSubjects();
        this.setupEventListeners();
        this.renderSubjectsList();
    }

    loadSubjects() {
        const saved = this.storage.get('subjects', []);
        const custom = Array.isArray(saved)
            ? saved.filter(subject => typeof subject === 'string' && subject && subject.toLowerCase() !== 'general' && !DEFAULT_SUBJECTS.includes(subject))
            : [];
        const subjects = [...DEFAULT_SUBJECTS, ...custom];
        if (JSON.stringify(saved) !== JSON.stringify(subjects)) {
            this.storage.set('subjects', subjects);
        }
        return subjects;
    }

    saveSubjects() {
        this.storage.set('subjects', this.subjects);
        if (window.PortalUI?.storage) {
            PortalUI.populateSubjects();
            StudyHome.render();
            this.onSubjectsChanged?.();
        }
    }

    addSubject(name) {
        if (!name || name.toLowerCase() === 'general' || this.subjects.includes(name)) return;
        this.subjects.push(name);
        this.saveSubjects();
        this.renderSubjectsList();
    }

    deleteSubject(name) {
        if (DEFAULT_SUBJECTS.includes(name)) return;
        this.subjects = this.subjects.filter(s => s !== name);
        this.saveSubjects();
        this.renderSubjectsList();
    }

    setupEventListeners() {
        const subjectsToggle = document.getElementById('subjectsToggle');
        const subjectsModal = document.getElementById('subjectsModal');
        const closeSubjects = document.getElementById('closeSubjects');
        const addSubjectBtn = document.getElementById('addSubjectBtn');
        const newSubjectName = document.getElementById('newSubjectName');

        if (subjectsToggle && subjectsModal) {
            subjectsToggle.addEventListener('click', () => {
                subjectsModal.classList.remove('hidden');
            });
        }
        if (closeSubjects && subjectsModal) {
            closeSubjects.addEventListener('click', () => {
                subjectsModal.classList.add('hidden');
            });
        }
        if (addSubjectBtn && newSubjectName) {
            addSubjectBtn.addEventListener('click', () => {
                this.addSubject(newSubjectName.value.trim());
                newSubjectName.value = '';
            });
            newSubjectName.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    this.addSubject(newSubjectName.value.trim());
                    newSubjectName.value = '';
                }
            });
        }
    }

    renderSubjectsList() {
        const subjectsList = document.getElementById('subjectsList');
        if (!subjectsList) return;
        subjectsList.innerHTML = '';
        this.subjects.forEach(subject => {
            const div = document.createElement('div');
            div.className = 'subject-item';
            div.textContent = PortalUI.subjectName(subject);
            if (!DEFAULT_SUBJECTS.includes(subject)) {
                const delBtn = document.createElement('button');
                delBtn.textContent = '🗑️';
                delBtn.className = 'btn btn-danger';
                delBtn.style.marginLeft = '1em';
                delBtn.onclick = () => this.deleteSubject(subject);
                div.appendChild(delBtn);
            }
            subjectsList.appendChild(div);
        });
    }
}
// STUDY DASHBOARD - Modular JavaScript Application
// Features: Pomodoro Timer, Quiz Engine, Notes, Study Tracking, Spaced Repetition
// ============================================================================

// ============================================================================
// STORAGE MANAGER - Handles all localStorage operations
// ============================================================================
class StorageManager {
    constructor(namespace = 'studyDashboard') {
        this.namespace = namespace;
        this.userId = null;
    }

    setUserScope(userId) {
        this.userId = userId || null;
    }

    getStoragePrefix() {
        return this.userId
            ? `${this.namespace}_user_${encodeURIComponent(this.userId)}_`
            : `${this.namespace}_`;
    }

    getStorageKey(key) {
        return `${this.getStoragePrefix()}${key}`;
    }

    set(key, data) {
        try {
            localStorage.setItem(this.getStorageKey(key), JSON.stringify(data));
            window.PortalBackend?.scheduleProgressSync(key);
            return true;
        } catch (e) {
            console.error('Storage error:', e);
            return false;
        }
    }

    get(key, defaultValue = null) {
        try {
            const item = localStorage.getItem(this.getStorageKey(key));
            return item ? JSON.parse(item) : defaultValue;
        } catch (e) {
            console.error('Storage error:', e);
            return defaultValue;
        }
    }

    remove(key) {
        localStorage.removeItem(this.getStorageKey(key));
    }

    clear() {
        const keys = Object.keys(localStorage);
        const prefix = this.getStoragePrefix();
        keys.filter(key => key.startsWith(prefix)
            && (this.userId || !key.startsWith(`${this.namespace}_user_`)))
            .forEach(key => localStorage.removeItem(key));
    }

    getAllKeys() {
        const keys = [];
        const prefix = this.getStoragePrefix();
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key?.startsWith(prefix)
                && (this.userId || !key.startsWith(`${this.namespace}_user_`))) {
                keys.push(key.replace(prefix, ''));
            }
        }
        return keys;
    }

    replaceAll(data) {
        this.getAllKeys()
            .filter(key => !Object.prototype.hasOwnProperty.call(data, key))
            .forEach(key => this.remove(key));
        Object.entries(data).forEach(([key, value]) => this.set(key, value));
    }
}

// ============================================================================
// QUIZ ENGINE - Dynamic quiz system with spaced repetition
// ============================================================================
class QuizEngine {
    constructor(storage) {
        this.storage = storage;
        this.currentQuiz = null;
        this.lastResult = null;
        this.studentName = '';
        this.userAnswers = [];
        this.currentQuestion = 0;
        this.quizSubmitted = false;

        this.setupEventListeners();
    }

    setupEventListeners() {
        document.getElementById('loadQuizBtn').addEventListener('click', () => this.handleQuizUpload());
        document.getElementById('quizFile').addEventListener('change', (e) => {
            if (e.target.files[0]) {
                this.loadQuizFromFile(e.target.files[0]);
            }
        });

        document.getElementById('nextQuestion').addEventListener('click', () => this.nextQuestion());
        document.getElementById('prevQuestion').addEventListener('click', () => this.previousQuestion());
        document.getElementById('submitQuiz').addEventListener('click', () => this.submitQuiz());
        document.getElementById('retakeQuiz').addEventListener('click', () => this.retakeQuiz());
        document.getElementById('backToQuiz').addEventListener('click', () => this.backToLoad());
        
    }

    handleQuizUpload() {
        document.getElementById('quizFile').click();
    }

    loadQuizFromFile(file) {
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const quiz = JSON.parse(e.target.result);
                if (!this.isValidQuiz(quiz)) {
                    throw new Error(PortalUI.text('invalidExamFile'));
                }
                this.showNameModal(quiz);
            } catch (error) {
                alert(PortalUI.text('invalidQuizJson'));
            }
        };
        reader.readAsText(file);
    }

    isValidQuiz(quiz) {
        return Boolean(
            quiz &&
            typeof quiz.title === 'string' &&
            Array.isArray(quiz.questions) &&
            quiz.questions.length > 0 &&
            quiz.questions.every(question =>
                question && typeof question.text === 'string' &&
                (!question.image || StudyImages.isValid(question.image)) &&
                (question.type === 'essay' || (
                    Array.isArray(question.options) &&
                    question.options.length >= 2 &&
                    Number.isInteger(question.correct) &&
                    question.correct >= 0 &&
                    question.correct < question.options.length
                ))
            )
        );
    }

    showNameModal(quiz) {
        if (!this.startQuiz(quiz)) return;
        if (window.PortalUI) {
            PortalUI.addExam(quiz, document.getElementById('quizSubject')?.value || DEFAULT_SUBJECTS[0]);
        }
        document.querySelector('.quiz-upload').classList.add('hidden');
    }

    startQuiz(quiz, draft = null, subject = draft?.subject || quiz.subject || document.getElementById('quizSubject').value) {
        const pending = StudyHome.examDraft();
        if (!draft && pending && !window.confirm(PortalUI.text('replaceExamDraft'))) return false;
        document.getElementById('submitQuiz').disabled = false;
        document.getElementById('quizSubject').value = subject;
        this.currentQuiz = quiz;
        this.examScope = this.storage.getStoragePrefix();
        document.getElementById('examSaveMessage').textContent = '';
        const user = window.PortalBackend?.user;
        this.studentName = window.PortalBackend?.profile?.display_name
            || user?.user_metadata?.display_name
            || user?.email?.split('@')[0]
            || PortalUI.text('guest');
        this.userAnswers = draft?.answers?.slice() || new Array(quiz.questions.length).fill(null);
        this.currentQuestion = draft?.index || 0;
        this.lastResult = null;
        this.quizSubmitted = false;
        this.essayAttemptId = null;
        document.getElementById('examSubmitError').textContent = '';

        document.getElementById('quizSession').classList.remove('hidden');
        document.getElementById('quizResults').classList.add('hidden');

        this.displayQuestion();
        PortalUI.renderExams();
        document.getElementById('quizSession').scrollIntoView({ block: 'start' });
        return true;
    }

    displayQuestion(saveDraft = true) {
        if (saveDraft) this.saveExamDraft();
        const question = this.currentQuiz.questions[this.currentQuestion];
        const isLastQuestion = this.currentQuestion === this.currentQuiz.questions.length - 1;
        const answeredCount = this.userAnswers.filter(answer => answer !== null).length;

        document.getElementById('quizTitle').textContent = this.currentQuiz.title || 'Quiz';
        document.getElementById('questionText').textContent = question.text;
        document.getElementById('questionProgress').textContent = PortalUI.text('answeredProgress', {
            answered: answeredCount,
            total: this.currentQuiz.questions.length
        });

        const progressPercent = (answeredCount / this.currentQuiz.questions.length) * 100;
        document.getElementById('progressFill').style.width = progressPercent + '%';

        const optionsContainer = document.getElementById('optionsContainer');
        optionsContainer.replaceChildren();
        StudyImages.render(document.getElementById('examQuestionImage'), question.image, PortalUI.text('examImage'));

        if (question.type === 'essay') {
            const input = document.createElement('textarea');
            input.className = 'exam-essay-answer';
            input.maxLength = 10000;
            input.dir = 'auto';
            input.placeholder = PortalUI.text('essayAnswer');
            input.setAttribute('aria-labelledby', 'questionText');
            input.value = this.userAnswers[this.currentQuestion] ?? '';
            input.addEventListener('input', () => {
                this.userAnswers[this.currentQuestion] = input.value.trim() ? input.value : null;
                this.updateAnswerProgress();
            });
            optionsContainer.appendChild(input);
        } else question.options.forEach((option, index) => {
            const button = document.createElement('button');
            button.className = 'option-btn';
            button.textContent = option;
            button.onclick = () => this.selectAnswer(index);

            if (this.userAnswers[this.currentQuestion] === index) {
                button.classList.add('selected');
            }

            optionsContainer.appendChild(button);
        });

        document.getElementById('prevQuestion').disabled = this.currentQuestion === 0;
        document.getElementById('nextQuestion').classList.toggle('hidden', isLastQuestion);
        document.getElementById('submitQuiz').classList.toggle('hidden', !isLastQuestion);

    }

    selectAnswer(index) {
        this.userAnswers[this.currentQuestion] = index;
        const buttons = document.querySelectorAll('.option-btn');
        buttons.forEach((btn, i) => {
            btn.classList.toggle('selected', i === index);
        });
        this.updateAnswerProgress();
    }

    saveExamDraft() {
        if (this.quizSubmitted || !this.currentQuiz || this.examScope !== this.storage.getStoragePrefix()) return;
        this.storage.set('examDraft', { kind: 'exam', title: this.currentQuiz.title, quiz: this.currentQuiz,
            answers: this.userAnswers, index: this.currentQuestion, subject: document.getElementById('quizSubject').value });
        StudyHome.remember({ kind: 'exam' });
    }

    updateAnswerProgress() {
        this.saveExamDraft();
        const answeredCount = this.userAnswers.filter(answer => answer !== null).length;
        document.getElementById('questionProgress').textContent = PortalUI.text('answeredProgress', {
            answered: answeredCount,
            total: this.currentQuiz.questions.length
        });
        document.getElementById('progressFill').style.width =
            `${(answeredCount / this.currentQuiz.questions.length) * 100}%`;
    }

    nextQuestion() {
        if (this.currentQuestion < this.currentQuiz.questions.length - 1) {
            this.currentQuestion++;
            this.displayQuestion();
        }
    }

    previousQuestion() {
        if (this.currentQuestion > 0) {
            this.currentQuestion--;
            this.displayQuestion();
        }
    }

    async submitQuiz() {
        if (this.quizSubmitted || this.examScope !== this.storage.getStoragePrefix()) return;
        this.quizSubmitted = true;
        const submitButton = document.getElementById('submitQuiz');
        submitButton.disabled = true;
        const submitError = document.getElementById('examSubmitError');
        submitError.textContent = '';
        const saveMessage = document.getElementById('examSaveMessage');
        saveMessage.textContent = PortalUI.text('savingExamResult');
        let correctCount = 0;
        const wrongAnswers = [];
        const essays = [];

        this.currentQuiz.questions.forEach((question, index) => {
            if (question.type === 'essay') {
                essays.push({ index, prompt: question.text, answer: this.userAnswers[index]?.trim() || '' });
                return;
            }
            const isCorrect = this.userAnswers[index] === question.correct;
            if (isCorrect) {
                correctCount++;
            } else {
                wrongAnswers.push({
                    text: question.text,
                    userAnswer: question.options[this.userAnswers[index]],
                    correctAnswer: question.options[question.correct]
                });
            }
        });

        const score = Math.round((correctCount / this.currentQuiz.questions.length) * 100);

        // Save quiz result locally
        const result = {
            attemptId: window.crypto?.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
                const random = Math.random() * 16 | 0;
                return (character === 'x' ? random : (random & 3 | 8)).toString(16);
            }),
            quizTitle: this.currentQuiz.title,
            date: new Date().toISOString(),
            score: score,
            correctCount: correctCount,
            totalQuestions: this.currentQuiz.questions.length,
            studentName: this.studentName
        };
        if (essays.length) {
            this.essayAttemptId ||= result.attemptId;
            result.attemptId = this.essayAttemptId;
            result.pending = true;
            const quiz = this.currentQuiz;
            const userId = PortalBackend.user?.id;
            try {
                if (!userId || !quiz.id) throw new Error(PortalUI.text('essaySignIn'));
                await PortalBackend.saveExamResult({ ...result, examId: quiz.id, essays, answers: this.userAnswers });
                if (PortalBackend.user?.id !== userId || this.currentQuiz !== quiz) {
                    submitButton.disabled = false;
                    return;
                }
            } catch (error) {
                this.quizSubmitted = false;
                submitButton.disabled = false;
                submitError.textContent = error.message;
                return;
            }
        }
        const results = this.storage.get('quizResults', []).filter(attempt => attempt.attemptId !== result.attemptId);
        results.push(result);
        const savedLocally = this.storage.set('quizResults', results);
        this.storage.set('examDraft', null);
        if (this.storage.get('lastStudy')?.kind === 'exam') StudyHome.remember(null);
        PortalUI.renderExams();
        PortalUI.updateDashboard();
        PortalUI.renderExamResults();
        this.displayResults(correctCount, wrongAnswers, score, result.pending);
        try {
            if (result.pending) {
                saveMessage.textContent = PortalUI.text('essayPending');
            } else if (window.PortalBackend?.user) {
                await PortalBackend.saveExamResult({
                    ...result,
                    examId: this.currentQuiz.id
                });
                saveMessage.textContent = PortalUI.text(savedLocally ? 'examResultSaved' : 'examResultSavedOnlineOnly');
            } else {
                saveMessage.textContent = PortalUI.text(savedLocally ? 'examResultSavedLocally' : 'localSaveFailed');
            }
        } catch (error) {
            saveMessage.textContent = PortalUI.text(savedLocally ? 'examResultCloudSaveFailed' : 'examResultSaveFailed', {
                message: error.message
            });
            console.error('Exam result cloud save failed:', error);
        } finally {
            submitButton.disabled = false;
        }
    }

    displayResults(correctCount, wrongAnswers, score, pending = false) {
        this.lastResult = { correctCount, wrongAnswers, score, pending };
        document.getElementById('quizSession').classList.add('hidden');
        document.getElementById('quizResults').classList.remove('hidden');

        document.getElementById('finalScore').textContent = pending ? PortalUI.text('essayPending') : score + '%';
        document.getElementById('correctCount').textContent = pending ? '—' : correctCount + '/' + this.currentQuiz.questions.length;

        const reviewContainer = document.getElementById('reviewContainer');
        reviewContainer.replaceChildren();
        const reviewHeading = document.createElement('h3');
        reviewHeading.textContent = PortalUI.text('reviewAnswers');
        reviewContainer.appendChild(reviewHeading);

        if (wrongAnswers.length > 0) {
            const wrongHeading = document.createElement('h4');
            wrongHeading.textContent = PortalUI.text('wrongAnswers');
            reviewContainer.appendChild(wrongHeading);
            wrongAnswers.forEach(wrong => {
                const div = document.createElement('div');
                div.className = 'review-item';
                const question = document.createElement('p');
                const questionText = document.createElement('strong');
                questionText.textContent = wrong.text;
                question.appendChild(questionText);
                const userAnswer = document.createElement('p');
                userAnswer.textContent = `${PortalUI.text('yourAnswer')}: ${wrong.userAnswer ?? PortalUI.text('noAnswer')}`;
                const correctAnswer = document.createElement('p');
                correctAnswer.textContent = `${PortalUI.text('correctAnswer')}: ${wrong.correctAnswer}`;
                correctAnswer.style.color = 'var(--success-color)';
                div.append(question, userAnswer, correctAnswer);
                reviewContainer.appendChild(div);
            });
        }

    }

    resetQuiz() {
        this.currentQuiz = null;
        this.lastResult = null;
        this.studentName = '';
        this.userAnswers = [];
        this.currentQuestion = 0;

        document.getElementById('quizSession').classList.add('hidden');
        document.getElementById('quizResults').classList.add('hidden');

        document.getElementById('quizFile').value = '';
    }

    retakeQuiz() {
        const quiz = this.currentQuiz;
        if (!quiz) {
            this.resetQuiz();
            return;
        }
        this.startQuiz(quiz);
    }

    backToLoad() {
        this.resetQuiz();
    }
}

// ============================================================================
// UI CONTROLLER - Manages tab switching and modal operations
// ============================================================================
class UIController {
    static init(storage) {
        this.setupTabNavigation();
        this.setupSettings(storage);
    }

    static setupTabNavigation() {
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const tabName = btn.dataset.tab;

                // Remove active from all buttons and panes
                document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
                document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));

                // Add active to clicked button and corresponding pane
                btn.classList.add('active');
                const pane = document.getElementById(tabName);
                if (pane) pane.classList.add('active');
                if (window.PortalUI) PortalUI.setPage(tabName);
            });
        });

        document.querySelectorAll('[data-open-tab]').forEach(button => {
            button.addEventListener('click', () => {
                document.querySelector(`.tab-btn[data-tab="${button.dataset.openTab}"]`)?.click();
            });
        });
        document.querySelectorAll('[data-open-profile]').forEach(button => {
            button.addEventListener('click', () => {
                document.querySelector('.tab-btn[data-tab="profile"]')?.click();
            });
        });
    }

    static setupSettings(storage) {
        const settingsModal = document.getElementById('settingsModal');
        document.getElementById('settingsToggle').addEventListener('click', () => {
            settingsModal.classList.remove('hidden');
            document.getElementById('closeSettings').focus();
        });

        settingsModal.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                document.getElementById('closeSettings').click();
            }
            if (event.key === 'Tab') {
                const items = [...settingsModal.querySelectorAll('button, input, select, a[href]')].filter(item => !item.disabled && item.getClientRects().length);
                const edge = event.shiftKey ? items[0] : items.at(-1);
                if (edge && document.activeElement === edge) {
                    event.preventDefault();
                    (event.shiftKey ? items.at(-1) : items[0]).focus();
                }
            }
        });
        document.getElementById('closeSettings').addEventListener('click', () => {
            document.getElementById('settingsToggle').focus();
            settingsModal.classList.add('hidden');
        });

        document.getElementById('soundToggle').addEventListener('change', (e) => {
            const settings = storage.get('settings', {});
            settings.soundEnabled = e.target.checked;
            storage.set('settings', settings);
        });

        const settings = storage.get('settings', {});
        document.getElementById('soundToggle').checked = settings.soundEnabled !== false;
        window.addEventListener('scroll', () => PortalUI.updateScrollShade(), { passive: true });
        PortalUI.applyTheme(settings.theme, storage, false);
        document.getElementById('themeSelect').addEventListener('change', (e) => {
            PortalUI.applyTheme(e.target.value, storage);
        });
        document.getElementById('themeToggle').addEventListener('click', () => {
            const selectedOption = document.getElementById('themeSelect').selectedOptions[0];
            PortalUI.applyTheme(selectedOption.dataset.alternateTheme, storage);
        });

        [
            ['notificationsToggle', 'notificationsEnabled'],
            ['chatNotificationsToggle', 'chatNotifications'],
            ['announcementNotificationsToggle', 'announcementNotifications']
        ].forEach(([id, key]) => {
            const checkbox = document.getElementById(id);
            checkbox.checked = settings[key] !== false;
            checkbox.addEventListener('change', () => {
                const nextSettings = storage.get('settings', {});
                nextSettings[key] = checkbox.checked;
                storage.set('settings', nextSettings);
                PortalUI.renderNotifications(PortalBackend.chatMessages || []);
            });
        });

        document.getElementById('profileVisibilityToggle').addEventListener('change', async event => {
            const checkbox = event.currentTarget;
            try {
                await PortalBackend.updateProfileVisibility(checkbox.checked);
            } catch (error) {
                checkbox.checked = !checkbox.checked;
                PortalUI.showFormMessage(document.getElementById('profileEditMessage'), error.message, 'error');
                console.error('Profile privacy update failed:', error);
            }
        });

        document.getElementById('replayTutorial').addEventListener('click', () => PortalUI.startTutorial(true));
    }
}

// ============================================================================
// FILES MANAGER - Manages file uploads with subject folders
// ============================================================================
class FilesManager {
    static init(storage) {
        this.storage = storage;
        this.files = this.loadFiles();
        this.render();
    }

    static loadFiles() {
        return this.storage.get('files', {});
    }

    static render() {
        const container = document.getElementById('filesFolders');
        if (!container) return;
        container.innerHTML = '';

        const selected = document.getElementById('filesSubjectFilter').value;
        const query = StudyHome.searchText(document.getElementById('filesSearch').value);
        const files = Object.entries(this.files).filter(([subject]) => !selected || selected === 'all' || subject === selected).flatMap(([subject, entries]) =>
            entries.filter(file => StudyHome.searchText(file.name).includes(query)).map(file => ({ ...file, subject }))
        );
        if (!files.length) {
            const empty = document.createElement('div');
            empty.className = 'empty-state';
            const heading = document.createElement('h3');
            heading.textContent = PortalUI.text('noFilesYet');
            const description = document.createElement('p');
            description.textContent = PortalUI.text('filesSetupText');
            if (query) empty.textContent = PortalUI.text('noSearchMatches');
            else empty.append(heading, description);
            container.appendChild(empty);
            return;
        }

        files.forEach(file => {
            const card = document.createElement('article');
            card.className = 'resource-card';
            const icon = document.createElement('span');
            icon.className = 'resource-icon';
            icon.textContent = this.fileExtension(file) === 'pdf' ? '▤' : '▧';
            const details = document.createElement('div');
            details.className = 'resource-details';
            const name = document.createElement('strong');
            name.textContent = file.name;
            const meta = document.createElement('span');
            meta.textContent = `${PortalUI.subjectName(file.subject)} · ${this.fileExtension(file).toUpperCase()}`;
            details.append(name, meta);

            const actions = document.createElement('div');
            actions.className = 'resource-actions';
            const view = document.createElement('button');
            view.className = 'btn btn-secondary';
            view.type = 'button';
            view.textContent = PortalUI.text('viewFile');
            view.addEventListener('click', () => this.openFile(file));
            const download = document.createElement('a');
            download.className = 'btn btn-primary';
            download.href = file.downloadUrl || file.url;
            download.download = file.downloadName || file.name;
            download.target = '_blank';
            download.rel = 'noopener noreferrer';
            download.textContent = PortalUI.text('downloadFile');
            download.addEventListener('click', () => this.trackDownload(file));
            const id = file.objectPath || file.url;
            actions.append(view, download, StudyHome.saveButton('file', id, file.name), StudyHome.planButton('file', id, file.name));
            card.append(icon, details, actions);
            if (PortalBackend.configured && PortalBackend.isAdmin()) {
                const adminActions = document.createElement('div');
                adminActions.className = 'resource-admin-actions';
                adminActions.append(
                    PortalUI.createAdminButton('edit', () => PortalUI.editFile(file)),
                    PortalUI.createAdminButton('delete', () => PortalUI.deleteFile(file))
                );
                card.appendChild(adminActions);
            }
            container.appendChild(card);
        });
    }

    static fileExtension(file) {
        const type = (file.type || '').toLowerCase();
        const typeExtensions = {
            'application/pdf': 'pdf',
            'text/plain': 'txt',
            'text/markdown': 'md',
            'image/png': 'png',
            'image/jpeg': 'jpg',
            'image/gif': 'gif'
        };
        return typeExtensions[type] || file.name.split('.').pop().toLowerCase();
    }

    static trackDownload(file) {
        const downloaded = PortalUI.storage.get('downloadedFiles', []);
        const key = file.objectPath || file.url || file.name;
        if (!downloaded.includes(key)) {
            downloaded.push(key);
            PortalUI.storage.set('downloadedFiles', downloaded);
            PortalUI.updateDashboard();
        }
    }

    static openFile(file) {
        if (!file.url) return;
        const url = new URL(file.url, window.location.href);
        if (!['http:', 'https:'].includes(url.protocol)) return;
        const modal = document.getElementById('fileViewerModal');
        const viewer = document.getElementById('fileViewer');
        const extension = this.fileExtension(file);
        if (!['pdf', 'txt', 'md', 'png', 'jpg', 'jpeg', 'gif'].includes(extension)) {
            window.open(url.href, '_blank', 'noopener,noreferrer');
            return;
        }
        document.getElementById('fileViewerTitle').textContent = file.name;
        StudyHome.openDocument(file, viewer, url);
        modal.classList.remove('hidden');
    }
}

// ============================================================================
// ============================================================================
// LANGUAGE SUPPORT (EN/AR)
// ============================================================================
const LANGUAGES = {
    en: {
        studyDashboard: 'Study Dashboard',
        totalStudied: 'Total Studied',
        dailyStreak: 'Daily Streak',
        timer: 'Timer',
        quiz: 'Quiz',
        notes: 'Notes',
        progress: 'Progress',
        start: 'Start',
        pause: 'Pause',
        reset: 'Reset',
        customizeIntervals: 'Customize Intervals',
        workDuration: 'Work Duration (minutes)',
        breakDuration: 'Break Duration (minutes)',
        applySettings: 'Apply Settings',
        sessionStats: 'Session Stats',
        sessionsCompleted: 'Sessions Completed:',
        totalBreaks: 'Total Breaks:',
        todaysFocus: "Today's Focus:",
        loadQuiz: 'Load Quiz',
        loadQuizJson: 'Load Quiz JSON',
        quizJsonFormat: 'Quiz JSON Format',
        quizTitle: 'Quiz',
        reviewNeeded: 'Review Needed',
        previous: '← Previous',
        next: 'Next →',
        submitQuiz: 'Submit Quiz',
        quizResults: 'Quiz Results',
        score: 'Score',
        correct: 'Correct',
        retakeQuiz: 'Retake Quiz',
        backToLoad: 'Back to Load',
        noteTitle: 'Note title...',
        save: '💾 Save',
        delete: '🗑️ Delete',
        notesList: 'Your Notes',
        writeNotes: 'Write your notes... (Markdown supported)',
        studyProgress: 'Study Progress',
        dailyGoalTracking: 'Daily Goal Tracking',
        quizPerformance: 'Quiz Performance',
        studyStreaks: 'Study Streaks',
        spacedRepetitionQueue: 'Spaced Repetition Queue',
        exportData: '📥 Export Data',
        importData: '📤 Import Data',
        clearAllData: 'Clear All Data',
        settings: 'Settings',
        subjectTools: 'Subject Tools',
        enableSound: 'Enable Sound Notifications',
        theme: 'Theme:',
        light: 'Light',
        dark: 'Dark',
        workTime: 'Work Time',
        breakTime: 'Break Time',
        lectures: 'Lectures',
        المحاضرات: 'Lectures',
        files: 'Files',
        adminMode: 'Admin Mode',
        uploadVideo: 'Upload Lecture Video',
        selectSubject: 'Select Subject',
        uploadFile: 'Upload File',
        selectFolder: 'Select Folder',
        adminPassword: 'Enter Admin Password',
        login: 'Login',
        setPasswordTitle: 'Set Admin Password:',
        setPassword: 'Set Password',
        videos: 'videos',
        files: 'files',
        uploadLectureVideo: 'Upload Lecture Video',
        lectureVideos: 'Lecture Videos',
        filesManagement: 'Files Management',
    },
    ar: {
        studyDashboard: 'لوحة الدراسة',
        totalStudied: 'إجمالي الدراسة',
        dailyStreak: 'سلسلة الأيام',
        timer: 'المؤقت',
        quiz: 'الاختبار',
        notes: 'ملاحظات',
        progress: 'التقدم',
        start: 'ابدأ',
        pause: 'إيقاف مؤقت',
        reset: 'إعادة',
        customizeIntervals: 'تخصيص الفترات',
        workDuration: 'مدة العمل (دقائق)',
        breakDuration: 'مدة الاستراحة (دقائق)',
        applySettings: 'تطبيق الإعدادات',
        sessionStats: 'إحصائيات الجلسة',
        sessionsCompleted: 'الجلسات المكتملة:',
        totalBreaks: 'إجمالي الاستراحات:',
        todaysFocus: 'تركيز اليوم:',
        loadQuiz: 'تحميل اختبار',
        loadQuizJson: 'تحميل ملف اختبار JSON',
        quizJsonFormat: 'تنسيق ملف الاختبار',
        quizTitle: 'الاختبار',
        reviewNeeded: 'مراجعة مطلوبة',
        previous: 'السابق ←',
        next: '→ التالي',
        submitQuiz: 'إرسال الاختبار',
        quizResults: 'نتائج الاختبار',
        score: 'النتيجة',
        correct: 'صحيح',
        retakeQuiz: 'إعادة الاختبار',
        backToLoad: 'العودة للتحميل',
        noteTitle: 'عنوان الملاحظة...',
        save: '💾 حفظ',
        delete: '🗑️ حذف',
        notesList: 'ملاحظاتك',
        writeNotes: 'اكتب ملاحظاتك... (يدعم ماركداون)',
        studyProgress: 'تقدم الدراسة',
        dailyGoalTracking: 'تتبع الهدف اليومي',
        quizPerformance: 'أداء الاختبار',
        studyStreaks: 'سلسلة الدراسة',
        spacedRepetitionQueue: 'قائمة التكرار المتباعد',
        exportData: '📥 تصدير البيانات',
        importData: '📤 استيراد البيانات',
        clearAllData: 'مسح كل البيانات',
        settings: 'الإعدادات',
        subjectTools: 'أدوات المواد',
        enableSound: 'تفعيل إشعارات الصوت',
        theme: 'السمة:',
        light: 'فاتح',
        dark: 'داكن',
        workTime: 'وقت العمل',
        breakTime: 'وقت الاستراحة',
        lectures: 'المحاضرات',
        lectures: 'المحاضرات',
        files: 'الملفات',
        adminMode: 'وضع المسؤول',
        uploadVideo: 'تحميل فيديو المحاضرة',
        selectSubject: 'اختر الموضوع',
        uploadFile: 'تحميل ملف',
        selectFolder: 'اختر المجلد',
        adminPassword: 'أدخل كلمة مرور المسؤول',
        login: 'تسجيل الدخول',
        setPasswordTitle: 'تعيين كلمة مرور المسؤول:',
        setPassword: 'تعيين كلمة المرور',
        videos: 'فيديوهات',
        filesCount: 'ملفات',
        uploadLectureVideo: 'تحميل فيديو المحاضرة',
        lectureVideos: 'فيديوهات المحاضرات',
        filesManagement: 'إدارة الملفات'
    }
};

const PORTAL_TRANSLATIONS = {
    en: {
        replaceExamDraft: 'Start a new attempt and replace your unfinished exam?', pdfPageFailed: 'Could not open this page. Try again or open the original file.', editStudyTask: 'Edit task', taskUpdated: 'Task updated.', completedStudyTasks: 'Completed ({count})', noPendingStudyTasks: 'You have no unfinished tasks.', focusLeaderboard: 'Weekly focus leaderboard', focusLeaderboardHint: 'Focus minutes since Monday (UTC). Join to show your Luma display name and weekly total to signed-in learners.', focusLeaderboardSignIn: 'Sign in to view the leaderboard.', focusLeaderboardLoading: 'Loading rankings…', focusLeaderboardLeave: 'Leave leaderboard', focusLeaderboardJoin: 'Join leaderboard', focusLeaderboardEmpty: 'No focus minutes on the leaderboard this week yet.', focusLeaderboardYou: 'You', focusLeaderboardLearner: 'Learner', focusLeaderboardMyRank: 'Your rank: {place} · {minutes} min', focusLeaderboardMinutes: '{minutes} min', focusLeaderboardFailed: 'Rankings are currently unavailable.', focusLeaderboardRetry: 'Retry',
        studySession: 'Study session', chooseSessionTasks: 'Choose tasks in the order you want to study them.', startSession: 'Start session', completeSessionStep: 'Complete step', endSession: 'End session', resumeSession: 'Resume study session', sessionStep: 'Step {step} of {total}', sessionSaveFailed: 'Could not save your session. Try again.', sessionCompleted: 'Session complete.', confirmEndSession: 'End this study session? Completed tasks will stay checked.', planResource: 'Add to study tasks', openStudyResource: 'Open resource', taskSaved: 'Task added.', taskSaveFailed: 'Could not save the task. Try again.', taskResourceUnavailable: 'This resource is currently unavailable.', findMaterial: 'Search by title', noSearchMatches: 'No matching titles', latestStudyUpdates: 'Latest updates', continueAt: 'Continue at', openPage: 'Open page', continueQuestion: 'Continue question', recentFiles: 'Recent files', library: 'Library', home: 'Home', lastActivity: 'Last activity', subjectShelf: 'Subjects', chooseSubject: 'Choose a subject', browseSubjects: 'Browse subjects', resumeActivity: 'Resume', pageLabel: 'Page', questionLabel: 'Question',
        metaDescription: 'Luma Study — your calm, connected learning space', mainNavigation: 'Main navigation',
        turnNoteIntoFlashcard: 'Turn into flashcard', watchFlashcardMoment: 'Watch this moment',
        flashcardFromNoteHint: 'Answer copied from the video note. Write a question and choose a deck.',
        ungradedEssays: 'Ungraded essays only', noUngradedEssays: 'No essays waiting for grading.',
        videoNoteTimeline: 'Note timeline',
        videoNotes: 'Video notes', videoNoteText: 'Note', videoNoteTime: 'Timestamp (optional)',
        useNoteCurrentTime: 'Use current time', saveVideoNote: 'Save note', noVideoNotes: 'No notes yet.',
        noteInvalidTime: 'Enter a time like 2:35 or 1:02:35.',
        noteTimeUnavailable: 'Start the video or type the timestamp yourself.',
        noteSaveFailed: 'Could not save your changes. Please try again.',
        noteSaved: 'Note saved.', openNoteVideo: 'Open video', jumpToNoteTime: 'Jump to this point in the video',
        deleteVideoNoteConfirm: 'Delete this video note?',
        videoEmbedUnavailable: 'YouTube could not play this video here. Use Watch on YouTube to open it in a new tab.',
        videoReferrerRequired: 'YouTube could not identify this page. Open Luma Study in your browser, or use Watch on YouTube.',
        closeVideo: 'Close video', youtubePlayer: 'YouTube video player', closeFileViewer: 'Close file viewer', filePreview: 'File preview',
        closeSettings: 'Close settings', closeWelcome: 'Close', changeLanguage: 'Change language', english: 'English', arabic: 'Arabic',
        enableSound: 'Enable sound notifications', theme: 'Theme:', light: 'Light', dark: 'Dark',
        themeLavenderDay: 'Lavender Day', themeIndigoNight: 'Indigo Night',
        themeOcean: 'Ocean Light', themeOceanDark: 'Ocean Dark',
        midnight: 'Midnight Dark', themeMidnight: 'Midnight Light',
        themeForest: 'Forest Light', themeForestDark: 'Forest Dark',
        themeSand: 'Sand Light', themeSandDark: 'Sand Dark',
        themeAmethyst: 'Amethyst Light', themeAmethystDark: 'Amethyst Dark',
        themeCherryBlossom: 'Cherry Blossom Light', themeCherryBlossomDark: 'Cherry Blossom Dark',
        madeWithLove: 'Made with ❤️ by',
        enterYourName: 'Please enter your name:', nameExample: 'e.g., John Doe', startQuiz: 'Start quiz',
        invalidQuizJson: 'Could not load the quiz. Check that the selected file is valid quiz JSON.',
        enterName: 'Please enter your name.', reviewAnswers: 'Review answers', wrongAnswers: 'Wrong answers:',
        savingExamResult: 'Saving your score…', examResultSaved: 'Score saved to your account.',
        examResultSavedOnlineOnly: 'Score saved to your account, but not on this device.',
        examResultSavedLocally: 'Score saved on this device. Sign in to save it to your account.',
        examResultCloudSaveFailed: 'Score saved on this device, but account sync failed: {message}',
        examResultSaveFailed: 'Could not save your score on this device or to your account: {message}',
        localSaveFailed: 'Could not save this score on this device.',
        yourAnswer: 'Your answer', correctAnswer: 'Correct answer', noAnswer: 'No answer selected',
        noteContentRequired: 'Note content cannot be empty.', noteSaved: 'Note saved!', confirmDeleteNote: 'Delete this note?',
        subjectArabic: 'Arabic', subjectEnglish: 'English', subjectHistory: 'History',
        quizTitle: 'Quiz', questionPrompt: 'Question text here', loadQuiz: 'Load quiz',
        loadQuizJson: 'Load quiz JSON', quizJsonFormat: 'Quiz JSON format',
        previous: '← Previous', next: 'Next →', submitQuiz: 'Submit quiz',
        quizResults: 'Quiz results', score: 'Score', correct: 'Correct',
        retakeQuiz: 'Retake quiz', backToLoad: 'Back to exams',
        workspace: 'WORKSPACE', dashboard: 'Dashboard', community: 'Community', videos: 'Videos', exams: 'Exams', files: 'Files', profile: 'Profile', settings: 'Settings', language: 'Language:',
        detailedProgress: 'Detailed study progress and data',
        guest: 'Guest learner', localProgress: 'Progress saved on this device', learningSpace: 'YOUR LEARNING SPACE',
        dashboardIntro: 'A clear view of your learning, all in one calm space.', globalRoom: 'GLOBAL ROOM',
        communityIntro: 'Ask a question, share an idea, and learn together.', everyoneTogether: 'Everyone, together',
        studyCommunity: 'Study community', oneSharedRoom: 'One shared room for every learner', setupRequired: 'Setup required',
        communityReadyTitle: 'Your study community is ready', communitySetupText: 'Connect a shared account and database to enable live messages for everyone.',
        setUpAccount: 'Set up an account', writeMessage: 'Write a message...', send: 'Send',
        communitySetupNote: 'Live chat is unavailable until shared backend credentials are configured.',
        yourAccount: 'YOUR ACCOUNT', profileIntro: 'Manage your account and keep your learning in sync.',
        notSignedIn: 'Not signed in', deviceOnly: 'Device-only mode', cloudSync: 'CLOUD SYNC',
        createAccount: 'Create your account', alreadyHaveAccount: 'I already have an account',
        backendSetupNeeded: 'Backend setup needed', backendSetupDescription: 'To enable secure sign-in and sync between devices, create a Supabase project and configure its public project URL and anonymous key. Never put a service-role key in the website.',
        name: 'Name', email: 'Email', password: 'Password', signOut: 'Sign out',
        knowledgeCheck: 'KNOWLEDGE CHECK', examIntro: 'Choose an exam and take it one question at a time.',
        yourJourney: 'YOUR JOURNEY', pastResults: 'Previous results', noResultsYet: 'Your completed exams and scores will appear here.',
        welcomeBack: 'WELCOME BACK', readyForToday: 'Ready for today?', browseVideos: 'Browse videos',
        examsCompleted: 'Exams completed', yourCompletedExams: 'Your completed exams', videosWatched: 'Videos watched',
        keepLearning: 'Keep learning at your pace', filesDownloaded: 'Files downloaded', resourcesForLater: 'Resources saved for later',
        studyStreak: 'Study streak', daysInARow: 'days in a row', whatsNext: "WHAT'S NEXT", upcomingExams: 'Upcoming exams',
        viewAll: 'View all →', noUpcomingExams: 'No upcoming exams yet.', freshlyAdded: 'FRESHLY ADDED',
        newVideos: 'New videos', noVideosYet: 'No videos have been added yet.', stayInTheLoop: 'STAY IN THE LOOP',
        updatesAndMessages: 'Updates & messages', openCommunity: 'Open community →', noNotifications: 'You’re all caught up.',
        watchAndLearn: 'WATCH & LEARN', videosIntro: 'Lessons and explainers, organized by subject.',
        resourceLibrary: 'RESOURCE LIBRARY', filesIntro: 'Browse, preview, and download books and study resources.',
        noFilesYet: 'No shared files are available yet.', filesSetupText: 'Study books and resources will appear here once they are added.',
        viewFile: 'Preview', downloadFile: 'Download',
        addVideo: 'Add video', videoTitle: 'Video title', youtubeTitleAuto: 'Fetched from YouTube', subject: 'Subject', youtubeUrl: 'YouTube link',
        videoLocalNotice: 'Only the platform owner can publish shared videos. Configure the backend and assign an owner account to enable content management.',
        saveVideo: 'Save video', cancel: 'Cancel', filterBySubject: 'Filter by subject', allSubjects: 'All subjects',
        fetchingVideoTitle: 'Getting the title from YouTube…', videoTitleLoaded: 'YouTube title loaded.',
        videoTitleUnavailable: 'Could not get this video title from YouTube. Check the link and try again.',
        edit: 'Edit', delete: 'Delete', confirmDeleteVideo: 'Delete this video?', confirmDeleteExam: 'Delete this exam?', confirmDeleteFile: 'Delete this file?',
        examJsonPlaceholder: 'Paste exam JSON here to create or edit an exam.',
        chooseFileOptional: 'Choose a file (optional when editing)', watchOnYoutube: 'Watch on YouTube',
        ownerOnly: 'Only the platform owner can add, edit, or delete shared content.',
        videosSetupText: 'YouTube lessons added by your study platform will appear here.',
        videoSavedLocal: 'Video saved on this device. Shared publishing requires backend setup.',
        invalidYoutube: 'Enter a valid YouTube video link.', answeredProgress: '{answered} of {total} answered',
        startExam: 'Start exam', questions: 'questions', noExams: 'No exams are available yet.',
        accountSetupRequired: 'Account service is not configured yet. Your account has not been created.',
        signIn: 'Sign in', noAccount: 'Need an account?', alreadyHaveAccountShort: 'Already registered?',
        newPassword: 'New password (optional)', saveChanges: 'Save changes', accountSettings: 'Account settings',
        accountCreated: 'Account created and signed in.', authRateLimit: 'Too many requests. Please wait a while before trying again.',
        invalidEmail: 'Enter a valid email address.',
        signInSuccess: 'Signed in successfully.', invalidCredentials: 'Email or password is incorrect.',
        accountExists: 'An account already exists for this email.', passwordTooShort: 'Use a password with at least 8 characters.',
        unexpectedError: 'Something went wrong. Please try again.', profileUpdated: 'Profile updated.',
        signInToChat: 'Sign in to join the chat', signInToChatNote: 'Sign in to read and send messages in the shared group.',
        cloudSynced: 'Synced across devices', signInToSync: 'Sign in to sync your progress', cloudSyncOn: 'Cloud sync is on',
        connected: 'Connected', noChatMessages: 'Be the first to start the conversation.',
        addEmoji: 'Add emoji', emojiPicker: 'Emoji picker',
        viewChatProfileFor: 'View {name}’s profile', profileLoading: 'Loading profile…',
        privateChatProfile: 'This learner keeps their profile private.', emptyChatProfileBio: 'No bio has been added.',
        chatProfileLoadFailed: 'Could not load this profile.', confirmDeleteChatMessage: 'Delete this message?',
        messageRequired: 'A message cannot be empty.', editMessagePlaceholder: 'Edit your message...',
        signInFirst: 'Sign in to join the shared group.', communityRespect: 'Keep the conversation kind and on topic.',
        adminOnly: 'Only platform admins can publish shared content.', chooseExamFile: 'Choose a valid exam JSON file.',
        invalidExamFile: 'Exam JSON needs a title and valid questions.',
        noteImage: 'Note image', removeNoteImage: 'Remove saved image', frontImage: 'Question image', backImage: 'Answer image',
        imageAttachmentError: 'Choose a PNG, JPG, or WebP image under 12 MB. If it still fails, try a smaller image.',
        imageQuestionNumber: 'Question number', examImage: 'Question image', attachExamImage: 'Attach image to question',
        chooseExamImage: 'Choose an existing question number and an image.',
        examChanged: 'The exam changed while the image was loading. Attach it again.',
        examImageAttached: 'Image attached. Publish or save the exam to keep it.',
        essayAnswer: 'Type your answer', essayPending: 'Awaiting grading', essaySignIn: 'Sign in and open a published exam to submit essay answers.',
        essayRight: 'Mark right', essayWrong: 'Mark wrong', essayUngraded: 'Ungraded',
        essayPrompt: 'Essay question', addEssayQuestion: 'Add essay question', essayQuestionAdded: 'Question added. Set a title in the exam JSON and publish when ready.',
        essayMarkedRight: 'Marked right', essayMarkedWrong: 'Marked wrong',
        examPublished: 'Exam published for all learners.', publishExam: 'Publish exam', examJson: 'Exam JSON',
        dueDate: 'Due date (optional)', addFile: 'Add file', fileTitle: 'File title', chooseFile: 'Choose a file',
        uploadFile: 'Upload file', fileDetailsRequired: 'Choose a file and enter its title.',
        unsupportedFileType: 'Use a PDF, text, Markdown, or image file.', fileUploaded: 'File shared with all learners.',
        videoPublished: 'Video published for all learners.', videoUpdated: 'Video updated.', examUpdated: 'Exam updated.', examDeleted: 'Exam deleted.',
        fileUpdated: 'File updated.', fileDeleted: 'File deleted.',
        tools: 'Tools', toolsIntro: 'Plan your study, focus, and review.',
        studyPlanner: 'STUDY PLANNER', studyTasks: 'Study tasks', taskTitle: 'Task',
        backToStudySession: 'Back to study session', currentStudyTask: 'Active step: {title}', studyTasksCompleted: 'Completed tasks', planFlashcardDeck: 'Add deck to study tasks', reviewDeckTask: 'Review flashcards: {title}', studyNoteTask: 'Review video note: {title}',
        homeSessionHint: 'Choose tasks and work through them one step at a time.', nextStudyTask: 'Next task: {title}',
        previousStudyStep: 'Previous step', nextStudyStep: 'Next step', finishStudySession: 'Finish session',
        taskLinks: 'Links (one per line)', taskScreenshot: 'Screenshot', removeTaskScreenshot: 'Remove current screenshot',
        invalidTaskLinks: 'Enter one full link per line, starting with https:// or http://.',
        savedResources: 'Saved videos and files', saveStudyResource: 'Save for later', removeSavedResource: 'Remove from saved',
        noSavedResources: 'Save videos or files from the Library to find them here.', savedResourceFailed: 'Could not update your saved items. Try again.',
        taskTitlePlaceholder: 'What would you like to study?', scheduleFor: 'Schedule for',
        addTask: 'Add task', completeTask: 'Mark complete', reopenTask: 'Mark incomplete',
        deleteTask: 'Delete task', noTasks: 'No study tasks yet.', taskScheduled: 'Scheduled',
        invalidFocusSettings: 'Use valid work, rest, and prompt intervals within the allowed ranges.',
        safeCheckpointDeferred: 'Finish your exam or current edit before reviewing a card.',
        cardSaveFailed: 'Could not save these cards on this device. Check your browser storage and try again.',
        createDeckFirst: 'Create a deck first', flashcardCount: '{count} cards',
        focusTimer: 'Focus timer', workSession: 'Work session', restSession: 'Rest session',
        workMinutes: 'Work (minutes)', restMinutes: 'Rest (minutes)',
        flashcardInterval: 'Flashcard prompt interval (minutes)', saveSettings: 'Save settings',
        studyProgress: 'STUDY PROGRESS', progressOverview: 'Progress overview',
        studyMinutes: 'Study minutes', completedFocusSessions: 'Focus sessions',
        streakDays: 'Day streak',
        flashcards: 'FLASHCARDS', myFlashcards: 'My flashcards', deckName: 'Deck name',
        flashcardInstructions: 'Type a question on the front and its answer on the back.',
        createDeck: 'Create deck', chooseDeck: 'Deck', cardFront: 'Question (front)', cardBack: 'Answer (back)',
        questionSide: 'Question', answerSide: 'Answer',
        addFlashcard: 'Add flashcard', reviewCards: 'Review cards', noFlashcards: 'Create a deck and add a card to get started.',
        known: 'Known', needsReviewStatus: 'Needs review', markKnown: 'I know this',
        needsReview: 'Needs review', flashcardCheckIn: 'Flashcard check-in', showAnswer: 'Show answer',
        ownerView: 'OWNER VIEW', learnerGrades: 'Learner grades',
        overallAverage: 'Overall average', noAverageYet: 'No scores yet', pastExamAttempts: 'Past exam attempts',
        attemptCount: '{count} attempts', examTitle: 'Exam', dateLabel: 'Date',
        noLearners: 'No learner exam results yet.', noLearnerAttempts: 'No exam attempts yet.',
        backToLearners: 'Back to learners', leaderboard: 'Leaderboard',
        leaderboardFor: 'Leaderboard: {title}', noLeaderboardEntries: 'No scores yet for this exam.',
        averageScore: 'Average score', rank: 'Rank', leaderboardLoading: 'Loading leaderboard…',
        leaderboardLoadFailed: 'The leaderboard could not be loaded.',
        browserPushFallback: 'Browser push is not configured for this app. In-app notifications remain available.',
        toolsComingSoon: 'Tools are coming soon',
        toolsEmptyText: 'We’ll add useful learning tools here in a future update.',
        start: 'Start', pause: 'Pause', reset: 'Reset',
        bio: 'Bio', bioPlaceholder: 'Tell other learners a little about yourself',
        profilePicture: 'Profile picture',
        fromTheOwner: 'FROM THE OWNER', announcements: 'Announcements', newAnnouncement: 'New announcement',
        announcementTitle: 'Announcement title', announcementMessage: 'Write an update for all learners...',
        publishAnnouncement: 'Publish', noAnnouncements: 'No announcements yet.',
        announcementPublished: 'Announcement published for all learners.',
        announcementDeleted: 'Announcement deleted.', announcementRequired: 'Enter a title and message.',
        confirmDeleteAnnouncement: 'Delete this announcement?',
        markAllRead: 'Mark all read', notificationsCount: '{count} unread notifications',
        notificationSettings: 'Notification settings', inAppNotifications: 'Show in-app notifications',
        chatNotifications: 'Community message alerts', announcementNotifications: 'Owner announcement alerts',
        privacySettings: 'Privacy', publicProfile: 'Share my bio with signed-in learners',
        privacyHint: 'Your email and password are never shown. Profile pictures are visible to signed-in chat members.',
        accountManagement: 'Account management', accountManagementHint: 'Change your password or sign out from your profile.',
        replayTutorial: 'Show the tutorial again', themeSwitchToDark: 'Dark mode', themeSwitchToLight: 'Light mode',
        avatarTooLarge: 'Profile pictures must be 2 MB or smaller.',
        invalidAvatarType: 'Choose a JPG, PNG, or WebP profile picture.',
        welcomeTitle: 'Welcome to Luma Study',
        welcomeDescription: 'Create an account to sync your learning between devices, or explore the study space first.',
        exploreFirst: 'Explore first', tutorialTitle: 'A quick tour',
        tutorialDashboard: 'Your dashboard brings together study progress, announcements, recent messages, and upcoming exams.',
        tutorialExams: 'Open Exams to take a quiz, review your results, and see upcoming exams.',
        tutorialResources: 'Use Videos for lessons and Files for shared books and study resources.',
        tutorialCommunity: 'Community is the shared chat. Your profile button is at the bottom of the sidebar; Tools has a planner, focus timer, progress, and flashcards.',
        tutorialSettings: 'Use the sun/moon button to change the theme. Settings includes language, notifications, privacy, and tutorial options.',
        skipTutorial: 'Skip tour', finishTutorial: 'Finish',
        disableEmailConfirmation: 'Email confirmation is still enabled in Supabase. Turn it off to sign users in immediately.'
    },
    ar: {
        replaceExamDraft: 'هل تريد بدء محاولة جديدة واستبدال الاختبار غير المكتمل؟', pdfPageFailed: 'تعذر فتح الصفحة. حاول مرة أخرى أو افتح الملف الأصلي.', editStudyTask: 'تعديل المهمة', taskUpdated: 'تم تعديل المهمة.', completedStudyTasks: 'المهام المكتملة ({count})', noPendingStudyTasks: 'لا توجد مهام غير مكتملة.', focusLeaderboard: 'لوحة ترتيب التركيز الأسبوعية', focusLeaderboardHint: 'دقائق التركيز منذ يوم الاثنين بالتوقيت العالمي. انضم لإظهار اسمك في لوما ومجموعك الأسبوعي للمتعلمين المسجلين.', focusLeaderboardSignIn: 'سجّل الدخول لعرض الترتيب.', focusLeaderboardLoading: 'جارٍ تحميل الترتيب…', focusLeaderboardLeave: 'غادر لوحة الترتيب', focusLeaderboardJoin: 'انضم إلى لوحة الترتيب', focusLeaderboardEmpty: 'لا توجد دقائق تركيز مسجلة في الترتيب هذا الأسبوع بعد.', focusLeaderboardYou: 'أنت', focusLeaderboardLearner: 'متعلم', focusLeaderboardMyRank: 'ترتيبك: {place} · {minutes} دقيقة', focusLeaderboardMinutes: '{minutes} دقيقة', focusLeaderboardFailed: 'الترتيب غير متاح حاليًا.', focusLeaderboardRetry: 'حاول مرة أخرى',
        studySession: 'جلسة دراسة', chooseSessionTasks: 'اختر المهام بالترتيب الذي تريد دراستها به.', startSession: 'ابدأ الجلسة', completeSessionStep: 'أكمل الخطوة', endSession: 'أنه الجلسة', resumeSession: 'تابع جلسة الدراسة', sessionStep: 'الخطوة {step} من {total}', sessionSaveFailed: 'تعذر حفظ الجلسة. حاول مرة أخرى.', sessionCompleted: 'اكتملت الجلسة.', confirmEndSession: 'هل تريد إنهاء جلسة الدراسة؟ ستظل المهام المكتملة محددة.', planResource: 'أضف إلى مهام الدراسة', openStudyResource: 'افتح المحتوى', taskSaved: 'تمت إضافة المهمة.', taskSaveFailed: 'تعذر حفظ المهمة. حاول مرة أخرى.', taskResourceUnavailable: 'هذا المحتوى غير متاح حاليًا.', findMaterial: 'ابحث بالعنوان', noSearchMatches: 'لا توجد عناوين مطابقة', latestStudyUpdates: 'آخر التحديثات', continueAt: 'متابعة من', openPage: 'فتح صفحة', continueQuestion: 'متابعة السؤال', recentFiles: 'الملفات الأخيرة', library: 'المكتبة', home: 'الرئيسية', lastActivity: 'آخر نشاط', subjectShelf: 'المواد الدراسية', chooseSubject: 'اختر مادة للبدء', browseSubjects: 'تصفح المواد', resumeActivity: 'متابعة', pageLabel: 'صفحة', questionLabel: 'سؤال',
        metaDescription: 'لوما للدراسة — مساحة تعلم هادئة ومترابطة', mainNavigation: 'التنقل الرئيسي',
        turnNoteIntoFlashcard: 'تحويل إلى بطاقة', watchFlashcardMoment: 'شاهد هذه اللحظة',
        flashcardFromNoteHint: 'تم نسخ الإجابة من ملاحظة الفيديو. اكتب سؤالًا واختر مجموعة.',
        ungradedEssays: 'الأسئلة المقالية غير المصححة فقط', noUngradedEssays: 'لا توجد إجابات مقالية بانتظار التصحيح.',
        videoNoteTimeline: 'الخط الزمني للملاحظات',
        videoNotes: 'ملاحظات الفيديو', videoNoteText: 'ملاحظة', videoNoteTime: 'الوقت في الفيديو (اختياري)',
        useNoteCurrentTime: 'استخدام الوقت الحالي', saveVideoNote: 'حفظ الملاحظة', noVideoNotes: 'لا توجد ملاحظات بعد.',
        noteInvalidTime: 'أدخل وقتًا مثل 2:35 أو 1:02:35.',
        noteTimeUnavailable: 'شغّل الفيديو أو اكتب الوقت بنفسك.',
        noteSaveFailed: 'تعذّر حفظ التغييرات. حاول مرة أخرى.',
        noteSaved: 'تم حفظ الملاحظة.', openNoteVideo: 'فتح الفيديو', jumpToNoteTime: 'الانتقال إلى هذا الوقت في الفيديو',
        deleteVideoNoteConfirm: 'هل تريد حذف ملاحظة الفيديو؟',
        videoEmbedUnavailable: 'تعذّر تشغيل الفيديو هنا. استخدم «شاهد على يوتيوب» لفتحه في علامة تبويب جديدة.',
        videoReferrerRequired: 'لم يتمكّن يوتيوب من التعرّف على هذه الصفحة. افتح Luma Study في متصفحك أو استخدم «شاهد على يوتيوب».',
        closeVideo: 'إغلاق الفيديو', youtubePlayer: 'مشغل فيديو يوتيوب', closeFileViewer: 'إغلاق عارض الملفات', filePreview: 'معاينة الملف',
        closeSettings: 'إغلاق الإعدادات', closeWelcome: 'إغلاق', changeLanguage: 'تغيير اللغة', english: 'الإنجليزية', arabic: 'العربية',
        enableSound: 'تفعيل إشعارات الصوت', theme: 'المظهر:', light: 'فاتح', dark: 'داكن',
        themeLavenderDay: 'الخزامى النهاري', themeIndigoNight: 'النيلي الليلي',
        themeOcean: 'المحيط الفاتح', themeOceanDark: 'المحيط الداكن',
        midnight: 'منتصف الليل الداكن', themeMidnight: 'منتصف الليل الفاتح',
        themeForest: 'الغابة الفاتح', themeForestDark: 'الغابة الداكن',
        themeSand: 'الرمال الفاتح', themeSandDark: 'الرمال الداكن',
        themeAmethyst: 'الجمشت الفاتح', themeAmethystDark: 'الجمشت الداكن',
        themeCherryBlossom: 'أزهار الكرز الفاتح', themeCherryBlossomDark: 'أزهار الكرز الداكن',
        madeWithLove: 'صُنع بكل ❤️ بواسطة',
        enterYourName: 'يرجى إدخال اسمك:', nameExample: 'مثال: أحمد محمد', startQuiz: 'ابدأ الاختبار',
        invalidQuizJson: 'تعذر تحميل الاختبار. تحقق من أن الملف المحدد بصيغة JSON صالحة للاختبارات.',
        enterName: 'يرجى إدخال اسمك.', reviewAnswers: 'مراجعة الإجابات', wrongAnswers: 'الإجابات الخاطئة:',
        savingExamResult: 'جارٍ حفظ نتيجتك…', examResultSaved: 'تم حفظ النتيجة في حسابك.',
        examResultSavedOnlineOnly: 'تم حفظ النتيجة في حسابك، لكن لم تُحفظ على هذا الجهاز.',
        examResultSavedLocally: 'تم حفظ النتيجة على هذا الجهاز. سجل الدخول لحفظها في حسابك.',
        examResultCloudSaveFailed: 'تم حفظ النتيجة على هذا الجهاز، لكن تعذرت المزامنة مع الحساب: {message}',
        examResultSaveFailed: 'تعذر حفظ النتيجة على هذا الجهاز أو في حسابك: {message}',
        localSaveFailed: 'تعذر حفظ النتيجة على هذا الجهاز.',
        yourAnswer: 'إجابتك', correctAnswer: 'الإجابة الصحيحة', noAnswer: 'لم يتم اختيار إجابة',
        noteContentRequired: 'لا يمكن أن يكون محتوى الملاحظة فارغاً.', noteSaved: 'تم حفظ الملاحظة!', confirmDeleteNote: 'هل تريد حذف هذه الملاحظة؟',
        subjectArabic: 'العربية', subjectEnglish: 'الإنجليزية', subjectHistory: 'التاريخ',
        quizTitle: 'الاختبار', questionPrompt: 'نص السؤال هنا', loadQuiz: 'تحميل اختبار',
        loadQuizJson: 'تحميل اختبار JSON', quizJsonFormat: 'تنسيق اختبار JSON',
        previous: 'السابق ←', next: '→ التالي', submitQuiz: 'إرسال الاختبار',
        quizResults: 'نتائج الاختبار', score: 'النتيجة', correct: 'صحيح',
        retakeQuiz: 'إعادة الاختبار', backToLoad: 'العودة إلى الاختبارات',
        workspace: 'مساحة العمل', dashboard: 'لوحة التحكم', community: 'المجتمع', videos: 'الفيديوهات', exams: 'الاختبارات', files: 'الملفات', profile: 'الملف الشخصي', settings: 'الإعدادات', language: 'اللغة:',
        detailedProgress: 'تفاصيل تقدم الدراسة والبيانات',
        guest: 'متعلم زائر', localProgress: 'التقدم محفوظ على هذا الجهاز', learningSpace: 'مساحة التعلم الخاصة بك',
        dashboardIntro: 'تابع تعلمك بوضوح وفي مساحة هادئة واحدة.', globalRoom: 'الغرفة العامة',
        communityIntro: 'اطرح سؤالاً وشارك فكرة وتعلم مع الآخرين.', everyoneTogether: 'الجميع معاً',
        studyCommunity: 'مجتمع الدراسة', oneSharedRoom: 'غرفة واحدة لجميع المتعلمين', setupRequired: 'الإعداد مطلوب',
        communityReadyTitle: 'مجتمع الدراسة جاهز', communitySetupText: 'اربط حساباً وقاعدة بيانات مشتركة لتفعيل الرسائل المباشرة للجميع.',
        setUpAccount: 'إعداد حساب', writeMessage: 'اكتب رسالة...', send: 'إرسال',
        communitySetupNote: 'المحادثة المباشرة غير متاحة حتى إعداد بيانات الخادم المشترك.',
        yourAccount: 'حسابك', profileIntro: 'أدر حسابك واحتفظ بتقدمك متزامناً.',
        notSignedIn: 'لم يتم تسجيل الدخول', deviceOnly: 'الحفظ على هذا الجهاز فقط', cloudSync: 'المزامنة السحابية',
        createAccount: 'أنشئ حسابك', alreadyHaveAccount: 'لدي حساب بالفعل',
        backendSetupNeeded: 'يلزم إعداد الخادم', backendSetupDescription: 'لتفعيل تسجيل الدخول الآمن والمزامنة بين الأجهزة، أنشئ مشروع Supabase وأضف رابط المشروع والمفتاح العام المجهول. لا تضع مفتاح الخدمة السري في الموقع.',
        name: 'الاسم', email: 'البريد الإلكتروني', password: 'كلمة المرور', signOut: 'تسجيل الخروج',
        knowledgeCheck: 'اختبر معلوماتك', examIntro: 'اختر اختباراً وأجب عن الأسئلة واحداً تلو الآخر.',
        yourJourney: 'رحلتك', pastResults: 'النتائج السابقة', noResultsYet: 'ستظهر هنا الاختبارات المكتملة ودرجاتك.',
        welcomeBack: 'مرحباً بعودتك', readyForToday: 'هل أنت مستعد لليوم؟', browseVideos: 'تصفح الفيديوهات',
        examsCompleted: 'الاختبارات المكتملة', yourCompletedExams: 'اختباراتك المكتملة', videosWatched: 'الفيديوهات المشاهدة',
        keepLearning: 'واصل التعلم بالوتيرة المناسبة لك', filesDownloaded: 'الملفات المنزلة', resourcesForLater: 'مصادر محفوظة لاحقاً',
        studyStreak: 'سلسلة الدراسة', daysInARow: 'أيام متتالية', whatsNext: 'ماذا بعد؟', upcomingExams: 'الاختبارات القادمة',
        viewAll: 'عرض الكل ←', noUpcomingExams: 'لا توجد اختبارات قادمة حالياً.', freshlyAdded: 'أضيفت حديثاً',
        newVideos: 'فيديوهات جديدة', noVideosYet: 'لم تتم إضافة فيديوهات بعد.', stayInTheLoop: 'ابق على اطلاع',
        updatesAndMessages: 'التحديثات والرسائل', openCommunity: 'افتح المجتمع ←', noNotifications: 'أنت على اطلاع بكل شيء.',
        watchAndLearn: 'شاهد وتعلم', videosIntro: 'دروس وشروحات مرتبة حسب المادة.',
        resourceLibrary: 'مكتبة المصادر', filesIntro: 'تصفح الكتب ومصادر الدراسة واعرضها أو نزّلها.',
        noFilesYet: 'لا توجد ملفات مشتركة حالياً.', filesSetupText: 'ستظهر كتب الدراسة والمصادر هنا عند إضافتها.',
        viewFile: 'معاينة', downloadFile: 'تنزيل',
        addVideo: 'إضافة فيديو', videoTitle: 'عنوان الفيديو', youtubeTitleAuto: 'يُجلب من يوتيوب', subject: 'المادة', youtubeUrl: 'رابط يوتيوب',
        videoLocalNotice: 'مالك المنصة وحده يستطيع نشر الفيديوهات المشتركة. أعد إعداد الخادم وعيّن حساباً للمالك لتفعيل إدارة المحتوى.',
        saveVideo: 'حفظ الفيديو', cancel: 'إلغاء', filterBySubject: 'تصفية حسب المادة', allSubjects: 'كل المواد',
        fetchingVideoTitle: 'جارٍ جلب العنوان من يوتيوب…', videoTitleLoaded: 'تم جلب عنوان الفيديو من يوتيوب.',
        videoTitleUnavailable: 'تعذر جلب عنوان الفيديو من يوتيوب. تحقق من الرابط وحاول مرة أخرى.',
        edit: 'تعديل', delete: 'حذف', confirmDeleteVideo: 'هل تريد حذف هذا الفيديو؟', confirmDeleteExam: 'هل تريد حذف هذا الاختبار؟', confirmDeleteFile: 'هل تريد حذف هذا الملف؟',
        examJsonPlaceholder: 'الصق بيانات الاختبار بصيغة JSON لإنشاء اختبار أو تعديله.',
        chooseFileOptional: 'اختر ملفاً (اختياري عند التعديل)', watchOnYoutube: 'شاهد على يوتيوب',
        ownerOnly: 'مالك المنصة وحده يستطيع إضافة المحتوى المشترك أو تعديله أو حذفه.',
        videosSetupText: 'ستظهر هنا دروس يوتيوب التي تضيفها منصة الدراسة.',
        videoSavedLocal: 'تم حفظ الفيديو على هذا الجهاز. النشر المشترك يتطلب إعداد الخادم.',
        invalidYoutube: 'أدخل رابط فيديو يوتيوب صالحاً.', answeredProgress: 'تمت الإجابة عن {answered} من {total}',
        startExam: 'ابدأ الاختبار', questions: 'أسئلة', noExams: 'لا توجد اختبارات متاحة حالياً.',
        accountSetupRequired: 'خدمة الحساب غير مُعدة بعد. لم يتم إنشاء حسابك.',
        signIn: 'تسجيل الدخول', noAccount: 'تحتاج إلى حساب؟', alreadyHaveAccountShort: 'لديك حساب بالفعل؟',
        newPassword: 'كلمة مرور جديدة (اختياري)', saveChanges: 'حفظ التغييرات', accountSettings: 'إعدادات الحساب',
        accountCreated: 'تم إنشاء الحساب وتسجيل الدخول.', authRateLimit: 'طلبات كثيرة. انتظر قليلاً قبل المحاولة مجدداً.',
        invalidEmail: 'أدخل بريداً إلكترونياً صالحاً.',
        signInSuccess: 'تم تسجيل الدخول بنجاح.', invalidCredentials: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
        accountExists: 'يوجد حساب مسجل بهذا البريد الإلكتروني.', passwordTooShort: 'استخدم كلمة مرور من 8 أحرف على الأقل.',
        unexpectedError: 'حدث خطأ. حاول مرة أخرى.', profileUpdated: 'تم تحديث الملف الشخصي.',
        signInToChat: 'سجل الدخول للانضمام إلى المحادثة', signInToChatNote: 'سجل الدخول لقراءة الرسائل وإرسالها في المجموعة.',
        cloudSynced: 'متزامن بين الأجهزة', signInToSync: 'سجل الدخول لمزامنة تقدمك', cloudSyncOn: 'المزامنة السحابية مفعلة',
        connected: 'متصل', noChatMessages: 'ابدأ المحادثة وكن أول من يرسل رسالة.',
        addEmoji: 'إضافة رمز تعبيري', emojiPicker: 'اختيار رمز تعبيري',
        viewChatProfileFor: 'عرض الملف الشخصي لـ{name}', profileLoading: 'جارٍ تحميل الملف الشخصي…',
        privateChatProfile: 'هذا المتعلم يحتفظ بملفه الشخصي خاصاً.', emptyChatProfileBio: 'لم تتم إضافة نبذة.',
        chatProfileLoadFailed: 'تعذر تحميل هذا الملف الشخصي.', confirmDeleteChatMessage: 'هل تريد حذف هذه الرسالة؟',
        messageRequired: 'لا يمكن أن تكون الرسالة فارغة.', editMessagePlaceholder: 'عدّل رسالتك...',
        signInFirst: 'سجل الدخول للانضمام إلى المجموعة.', communityRespect: 'يرجى الحفاظ على حوار لطيف ومرتبط بالدراسة.',
        adminOnly: 'يمكن لمسؤولي المنصة فقط نشر المحتوى المشترك.', chooseExamFile: 'اختر ملف JSON صالحاً للاختبار.',
        invalidExamFile: 'يجب أن يحتوي JSON على عنوان وأسئلة اختيار من متعدد صالحة.',
        noteImage: 'صورة الملاحظة', removeNoteImage: 'إزالة الصورة المحفوظة', frontImage: 'صورة السؤال', backImage: 'صورة الإجابة',
        imageAttachmentError: 'اختر صورة PNG أو JPG أو WebP أقل من 12 ميجابايت. جرّب صورة أصغر إذا تعذّر رفعها.',
        imageQuestionNumber: 'رقم السؤال', examImage: 'صورة السؤال', attachExamImage: 'إرفاق صورة بالسؤال',
        chooseExamImage: 'اختر رقم سؤال موجود وصورة.',
        examChanged: 'تغيّر الاختبار أثناء تحميل الصورة. أرفق الصورة مرة أخرى.',
        examImageAttached: 'تم إرفاق الصورة. احفظ الاختبار أو انشره.',
        essayAnswer: 'اكتب إجابتك', essayPending: 'بانتظار التصحيح', essaySignIn: 'سجّل الدخول وافتح اختبارًا منشورًا لإرسال الإجابات المقالية.',
        essayRight: 'صحيح', essayWrong: 'خطأ', essayUngraded: 'لم تُصحّح',
        essayPrompt: 'سؤال مقالي', addEssayQuestion: 'إضافة سؤال مقالي', essayQuestionAdded: 'تمت إضافة السؤال. اكتب عنوان الاختبار وانشره عندما يصبح جاهزًا.',
        essayMarkedRight: 'صُحّحت كإجابة صحيحة', essayMarkedWrong: 'صُحّحت كإجابة خاطئة',
        examPublished: 'تم نشر الاختبار لجميع المتعلمين.',  publishExam: 'نشر الاختبار', examJson: 'ملف JSON للاختبار',
        dueDate: 'موعد الاختبار (اختياري)', addFile: 'إضافة ملف', fileTitle: 'عنوان الملف', chooseFile: 'اختر ملفاً',
        uploadFile: 'رفع الملف', fileDetailsRequired: 'اختر ملفاً وأدخل عنوانه.',
        unsupportedFileType: 'استخدم PDF أو ملفاً نصياً أو Markdown أو صورة.', fileUploaded: 'تمت مشاركة الملف مع جميع المتعلمين.',
        videoPublished: 'تم نشر الفيديو لجميع المتعلمين.', videoUpdated: 'تم تحديث الفيديو.', examUpdated: 'تم تحديث الاختبار.', examDeleted: 'تم حذف الاختبار.',
        fileUpdated: 'تم تحديث الملف.', fileDeleted: 'تم حذف الملف.',
        tools: 'الأدوات', toolsIntro: 'خطط لدراستك وركّز وراجع ما تعلمته.',
        studyPlanner: 'مخطط الدراسة', studyTasks: 'مهام الدراسة', taskTitle: 'المهمة',
        backToStudySession: 'العودة إلى جلسة الدراسة', currentStudyTask: 'الخطوة الحالية: {title}', studyTasksCompleted: 'المهام المكتملة', planFlashcardDeck: 'أضف المجموعة إلى مهام الدراسة', reviewDeckTask: 'راجع البطاقات: {title}', studyNoteTask: 'راجع ملاحظة الفيديو: {title}',
        homeSessionHint: 'اختر المهام وأنجزها خطوة بخطوة.', nextStudyTask: 'المهمة التالية: {title}',
        previousStudyStep: 'الخطوة السابقة', nextStudyStep: 'الخطوة التالية', finishStudySession: 'أكمل الجلسة',
        taskLinks: 'الروابط (رابط واحد في كل سطر)', taskScreenshot: 'لقطة شاشة', removeTaskScreenshot: 'حذف لقطة الشاشة الحالية',
        invalidTaskLinks: 'أدخل رابطًا كاملًا في كل سطر يبدأ بـ https:// أو http://.',
        savedResources: 'الفيديوهات والملفات المحفوظة', saveStudyResource: 'احفظ لوقت لاحق', removeSavedResource: 'أزل من المحفوظات',
        noSavedResources: 'احفظ الفيديوهات أو الملفات من المكتبة لتجدها هنا.', savedResourceFailed: 'تعذر تحديث العناصر المحفوظة. حاول مرة أخرى.',
        taskTitlePlaceholder: 'ما الموضوع الذي تريد دراسته؟', scheduleFor: 'موعد الدراسة',
        addTask: 'إضافة مهمة', completeTask: 'تحديد كمكتملة', reopenTask: 'إعادة فتح المهمة',
        deleteTask: 'حذف المهمة', noTasks: 'لا توجد مهام دراسية بعد.', taskScheduled: 'الموعد',
        invalidFocusSettings: 'أدخل فترات عمل واستراحة ومراجعة صالحة ضمن الحدود المسموح بها.',
        safeCheckpointDeferred: 'أكمل الاختبار أو التعديل الحالي قبل مراجعة البطاقة.',
        cardSaveFailed: 'تعذّر حفظ البطاقات على هذا الجهاز. تحقّق من مساحة تخزين المتصفح وحاول مجدداً.',
        createDeckFirst: 'أنشئ مجموعة أولاً', flashcardCount: '{count} بطاقة',
        focusTimer: 'مؤقت التركيز', workSession: 'جلسة عمل', restSession: 'جلسة استراحة',
        workMinutes: 'العمل (بالدقائق)', restMinutes: 'الاستراحة (بالدقائق)',
        flashcardInterval: 'الفاصل بين مطالبات البطاقات (بالدقائق)', saveSettings: 'حفظ الإعدادات',
        studyProgress: 'تقدم الدراسة', progressOverview: 'نظرة عامة على التقدم',
        studyMinutes: 'دقائق الدراسة', completedFocusSessions: 'جلسات التركيز',
        streakDays: 'أيام متتالية',
        flashcards: 'البطاقات التعليمية', myFlashcards: 'بطاقاتي التعليمية', deckName: 'اسم المجموعة',
        flashcardInstructions: 'اكتب سؤالاً على الوجه الأمامي وإجابته على الوجه الخلفي.',
        createDeck: 'إنشاء مجموعة', chooseDeck: 'المجموعة', cardFront: 'السؤال (الوجه الأمامي)', cardBack: 'الإجابة (الوجه الخلفي)',
        questionSide: 'السؤال', answerSide: 'الإجابة',
        addFlashcard: 'إضافة بطاقة', reviewCards: 'مراجعة البطاقات', noFlashcards: 'أنشئ مجموعة وأضف بطاقة للبدء.',
        known: 'معروفة', needsReviewStatus: 'تحتاج إلى مراجعة', markKnown: 'أعرف هذه الإجابة',
        needsReview: 'تحتاج إلى مراجعة', flashcardCheckIn: 'مراجعة بطاقة تعليمية', showAnswer: 'إظهار الإجابة',
        ownerView: 'عرض المالك', learnerGrades: 'درجات المتعلمين',
        overallAverage: 'المعدل العام', noAverageYet: 'لا توجد درجات بعد', pastExamAttempts: 'محاولات الاختبارات السابقة',
        attemptCount: '{count} محاولة', examTitle: 'الاختبار', dateLabel: 'التاريخ',
        noLearners: 'لا توجد نتائج اختبارات للمتعلمين بعد.', noLearnerAttempts: 'لا توجد محاولات اختبارات بعد.',
        backToLearners: 'العودة إلى المتعلمين', leaderboard: 'لوحة المتصدرين',
        leaderboardFor: 'لوحة المتصدرين: {title}', noLeaderboardEntries: 'لا توجد درجات لهذا الاختبار بعد.',
        averageScore: 'متوسط الدرجة', rank: 'الترتيب', leaderboardLoading: 'جارٍ تحميل لوحة المتصدرين…',
        leaderboardLoadFailed: 'تعذر تحميل لوحة المتصدرين.',
        browserPushFallback: 'إشعارات المتصفح الفورية غير مُعدة لهذا التطبيق. تظل الإشعارات داخل التطبيق متاحة.',
        toolsComingSoon: 'الأدوات قادمة قريباً',
        toolsEmptyText: 'سنضيف أدوات تعليمية مفيدة هنا في تحديث مستقبلي.',
        start: 'ابدأ', pause: 'إيقاف مؤقت', reset: 'إعادة',
        bio: 'نبذة', bioPlaceholder: 'أخبر المتعلمين قليلاً عن نفسك',
        profilePicture: 'الصورة الشخصية',
        fromTheOwner: 'من مالك المنصة', announcements: 'الإعلانات', newAnnouncement: 'إعلان جديد',
        announcementTitle: 'عنوان الإعلان', announcementMessage: 'اكتب تحديثاً لجميع المتعلمين...',
        publishAnnouncement: 'نشر', noAnnouncements: 'لا توجد إعلانات بعد.',
        announcementPublished: 'تم نشر الإعلان لجميع المتعلمين.',
        announcementDeleted: 'تم حذف الإعلان.', announcementRequired: 'أدخل عنواناً ورسالة.',
        confirmDeleteAnnouncement: 'هل تريد حذف هذا الإعلان؟',
        markAllRead: 'تحديد الكل كمقروء', notificationsCount: '{count} إشعار غير مقروء',
        notificationSettings: 'إعدادات الإشعارات', inAppNotifications: 'عرض الإشعارات داخل الموقع',
        chatNotifications: 'تنبيهات رسائل المجتمع', announcementNotifications: 'تنبيهات إعلانات المالك',
        privacySettings: 'الخصوصية', publicProfile: 'مشاركة نبذتي مع المتعلمين المسجلين',
        privacyHint: 'لن يظهر بريدك الإلكتروني أو كلمة مرورك. تظهر الصور الشخصية لأعضاء المحادثة المسجلين.',
        accountManagement: 'إدارة الحساب', accountManagementHint: 'غيّر كلمة المرور أو سجّل الخروج من ملفك الشخصي.',
        replayTutorial: 'عرض الشرح مرة أخرى', themeSwitchToDark: 'الوضع الداكن', themeSwitchToLight: 'الوضع الفاتح',
        avatarTooLarge: 'يجب ألا يتجاوز حجم الصورة الشخصية 2 ميغابايت.',
        invalidAvatarType: 'اختر صورة بصيغة JPG أو PNG أو WebP.',
        welcomeTitle: 'مرحباً بك في لوما للدراسة',
        welcomeDescription: 'أنشئ حساباً لمزامنة تعلمك بين الأجهزة، أو استكشف مساحة الدراسة أولاً.',
        exploreFirst: 'استكشف أولاً', tutorialTitle: 'جولة سريعة',
        tutorialDashboard: 'تجمع لوحة التحكم تقدمك الدراسي والإعلانات والرسائل الحديثة والاختبارات القادمة.',
        tutorialExams: 'افتح الاختبارات لأداء الاختبارات ومراجعة النتائج والاطلاع على المواعيد القادمة.',
        tutorialResources: 'استخدم الفيديوهات للدروس والملفات للكتب ومصادر الدراسة المشتركة.',
        tutorialCommunity: 'المجتمع هو المحادثة المشتركة. زر ملفك الشخصي أسفل القائمة الجانبية، وتضم الأدوات مخططاً ومؤقت تركيز وتقدماً وبطاقات تعليمية.',
        tutorialSettings: 'استخدم زر الشمس والقمر لتغيير المظهر. تتضمن الإعدادات اللغة والإشعارات والخصوصية وخيارات الشرح.',
        skipTutorial: 'تخطي الجولة', finishTutorial: 'إنهاء',
        disableEmailConfirmation: 'لا يزال تأكيد البريد مفعلاً في Supabase. أوقفه لتسجيل دخول المستخدمين فوراً.'
    }
};

function updateLanguageUI(lang) {
    const t = LANGUAGES[lang] || LANGUAGES.en;
    const languageSelect = document.getElementById('languageSelect');
    if (languageSelect) languageSelect.value = lang;
    // Header
    const h1 = document.querySelector('.site-title');
    if (h1) h1.textContent = 'Luma Study';
    const statLabels = document.querySelectorAll('.stat-label');
    if (statLabels[0]) statLabels[0].textContent = t.totalStudied;
    if (statLabels[1]) statLabels[1].textContent = t.dailyStreak;
    // Tabs
    document.querySelectorAll('.tab-btn [data-i18n]').forEach(label => {
        const key = label.dataset.i18n;
        if (PORTAL_TRANSLATIONS[lang]?.[key]) label.textContent = PORTAL_TRANSLATIONS[lang][key];
    });
    // Timer
    const timerStart = document.getElementById('timerStart');
    if (timerStart) timerStart.textContent = t.start;
    const timerPause = document.getElementById('timerPause');
    if (timerPause) timerPause.textContent = t.pause;
    const timerReset = document.getElementById('timerReset');
    if (timerReset) timerReset.textContent = t.reset;
    const timerSettingsH3 = document.querySelector('.timer-settings h3');
    if (timerSettingsH3) timerSettingsH3.textContent = t.customizeIntervals;
    const settingsGroupLabels = document.querySelectorAll('.settings-group label');
    if (settingsGroupLabels[0]) settingsGroupLabels[0].textContent = t.workDuration;
    if (settingsGroupLabels[1]) settingsGroupLabels[1].textContent = t.breakDuration;
    const applyTimerSettings = document.getElementById('applyTimerSettings');
    if (applyTimerSettings) applyTimerSettings.textContent = t.applySettings;
    const timerStatsH3 = document.querySelector('.timer-stats h3');
    if (timerStatsH3) timerStatsH3.textContent = t.sessionStats;
    const statRowSpans = document.querySelectorAll('.stat-row span');
    if (statRowSpans[0]) statRowSpans[0].textContent = t.sessionsCompleted;
    if (statRowSpans[2]) statRowSpans[2].textContent = t.totalBreaks;
    if (statRowSpans[4]) statRowSpans[4].textContent = t.todaysFocus;
    // Quiz
    const quizUploadH3 = document.querySelector('.quiz-upload h3');
    if (quizUploadH3) quizUploadH3.textContent = t.loadQuiz;
    const loadQuizBtn = document.getElementById('loadQuizBtn');
    if (loadQuizBtn) loadQuizBtn.textContent = t.loadQuizJson;
    const quizFormatHelpSummary = document.querySelector('.quiz-format-help summary [data-i18n="quizJsonFormat"]');
    if (quizFormatHelpSummary) quizFormatHelpSummary.textContent = t.quizJsonFormat;
    const quizTitle = document.getElementById('quizTitle');
    if (quizTitle && !window.quizEngine?.currentQuiz) quizTitle.textContent = t.quizTitle;
    const repetitionFlag = document.getElementById('repetitionFlag');
    if (repetitionFlag) repetitionFlag.textContent = '⚠️ ' + t.reviewNeeded;
    const prevQuestion = document.getElementById('prevQuestion');
    if (prevQuestion) prevQuestion.textContent = t.previous;
    const nextQuestion = document.getElementById('nextQuestion');
    if (nextQuestion) nextQuestion.textContent = t.next;
    const submitQuiz = document.getElementById('submitQuiz');
    if (submitQuiz) submitQuiz.textContent = t.submitQuiz;
    const quizResultsH2 = document.querySelector('#quizResults h2');
    if (quizResultsH2) quizResultsH2.textContent = t.quizResults;
    const resultLabels = document.querySelectorAll('.result-label');
    if (resultLabels[0]) resultLabels[0].textContent = t.score;
    if (resultLabels[1]) resultLabels[1].textContent = t.correct;
    const retakeQuiz = document.getElementById('retakeQuiz');
    if (retakeQuiz) retakeQuiz.textContent = t.retakeQuiz;
    const backToQuiz = document.getElementById('backToQuiz');
    if (backToQuiz) backToQuiz.textContent = t.backToLoad;
    // Notes
    const noteTitle = document.getElementById('noteTitle');
    if (noteTitle) noteTitle.placeholder = t.noteTitle;
    const saveNote = document.getElementById('saveNote');
    if (saveNote) saveNote.textContent = t.save;
    const deleteNote = document.getElementById('deleteNote');
    if (deleteNote) deleteNote.textContent = t.delete;
    const notesListH3 = document.querySelector('.notes-list h3');
    if (notesListH3) notesListH3.textContent = t.notesList;
    const noteContent = document.getElementById('noteContent');
    if (noteContent) noteContent.placeholder = t.writeNotes;
    // Progress
    const progressH2 = document.querySelector('#progress h2');
    if (progressH2) progressH2.textContent = t.studyProgress;
    const progressCardH3s = document.querySelectorAll('.progress-card h3');
    if (progressCardH3s[0]) progressCardH3s[0].textContent = t.dailyGoalTracking;
    if (progressCardH3s[1]) progressCardH3s[1].textContent = t.quizPerformance;
    if (progressCardH3s[2]) progressCardH3s[2].textContent = t.studyStreaks;
    if (progressCardH3s[3]) progressCardH3s[3].textContent = t.spacedRepetitionQueue;
    const exportData = document.getElementById('exportData');
    if (exportData) exportData.textContent = t.exportData;
    const importData = document.getElementById('importData');
    if (importData) importData.textContent = t.importData;
    const clearAllData = document.getElementById('clearAllData');
    if (clearAllData) clearAllData.textContent = t.clearAllData;
    // Settings
    const settingsModalH2 = document.querySelector('#settingsModal h2');
    if (settingsModalH2) settingsModalH2.textContent = t.settings;
    // Timer label (dynamic)
    const timerLabel = document.getElementById('timerLabel');
    if (timerLabel) {
        timerLabel.textContent = timerLabel.textContent.includes('Work') || timerLabel.textContent.includes('العمل') ? t.workTime : t.breakTime;
    }
    // RTL support
    if (lang === 'ar') {
        document.documentElement.lang = 'ar';
        document.documentElement.setAttribute('dir', 'rtl');
        document.body.style.textAlign = 'right';
    } else {
        document.documentElement.lang = 'en';
        document.documentElement.setAttribute('dir', 'ltr');
        document.body.style.textAlign = '';
    }
    document.querySelectorAll('[data-i18n]').forEach(element => {
        const translation = PORTAL_TRANSLATIONS[lang]?.[element.dataset.i18n];
        if (translation) element.textContent = translation;
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(element => {
        const translation = PORTAL_TRANSLATIONS[lang]?.[element.dataset.i18nPlaceholder];
        if (translation) element.placeholder = translation;
    });
    document.querySelectorAll('[data-i18n-title], [data-i18n-aria-label], [data-i18n-content]').forEach(element => {
        [
            ['title', element.dataset.i18nTitle],
            ['aria-label', element.dataset.i18nAriaLabel],
            ['content', element.dataset.i18nContent]
        ].forEach(([attribute, key]) => {
            const translation = PORTAL_TRANSLATIONS[lang]?.[key];
            if (!translation) return;
            if (attribute === 'content') element.setAttribute('content', translation);
            else element.setAttribute(attribute, translation);
        });
    });
    const activeTab = document.querySelector('.tab-pane.active')?.id || 'dashboard';
    if (window.PortalUI) {
        PortalUI.setPage(activeTab);
        PortalUI.refreshDynamicLabels();
        PortalUI.updateDate();
        PortalUI.populateSubjects();
        PortalUI.renderVideos();
        PortalUI.renderExams();
        PortalUI.renderExamResults();
        PortalUI.updateDashboard();
        PortalUI.renderAnnouncements();
        PortalUI.renderNotifications(PortalBackend.chatMessages || []);
        PortalUI.syncProfileDisplay();
        PortalUI.renderOwnerLearners();
        FilesManager.render();
    }
    window.subjectsManager?.renderSubjectsList();
    window.studyTools?.refreshLanguage();
    window.videoNotes?.refresh();
    if (window.quizEngine?.currentQuiz && !document.getElementById('quizSession').classList.contains('hidden')) {
        window.quizEngine.displayQuestion(false);
    } else if (window.quizEngine?.currentQuiz
        && window.quizEngine.lastResult
        && !document.getElementById('quizResults').classList.contains('hidden')) {
        window.quizEngine.displayResults(
            window.quizEngine.lastResult.correctCount,
            window.quizEngine.lastResult.wrongAnswers,
            window.quizEngine.lastResult.score,
            window.quizEngine.lastResult.pending
        );
    }
}

window.PortalUI = {
    storage: null,
    videos: [],
    exams: [],
    announcements: [],
    ownerExamResults: [],
    ownerLearnerProfiles: [],
    selectedOwnerLearnerId: null,
    expandedLeaderboardIds: new Set(),
    notificationEntries: [],
    announcementToastTimers: new Map(),
    hasReceivedAnnouncements: false,
    avatarPreviewUrl: null,
    currentTab: 'dashboard',
    authMode: 'signup',
    editingVideoId: null,
    editingExamId: null,
    editingFile: null,
    tutorialStep: 0,
    tutorialActive: false,
    lastTutorialUserId: null,
    lastSessionUserId: null,
    chatEditingMessageId: null,
    chatSavingMessageId: null,
    chatNeedsInitialScroll: false,
    chatProfileTrigger: null,
    chatProfileRequestId: 0,

    subjectName(subject) {
        const key = {
            Arabic: 'subjectArabic',
            English: 'subjectEnglish',
            History: 'subjectHistory'
        }[subject];
        return key ? this.text(key) : subject;
    },

    text(key, values = {}) {
        let value = PORTAL_TRANSLATIONS[this.storage?.get('language', 'ar') || 'ar']?.[key]
            || PORTAL_TRANSLATIONS.en[key]
            || key;
        Object.entries(values).forEach(([name, replacement]) => {
            value = value.replace(`{${name}}`, replacement);
        });
        return value;
    },

    playNotificationSound(type) {
        const settings = this.storage.get('settings', {});
        const categoryEnabled = type === 'chat'
            ? settings.chatNotifications !== false
            : settings.announcementNotifications !== false;
        if (settings.soundEnabled === false || settings.notificationsEnabled === false || !categoryEnabled) return;
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;
        try {
            const context = new AudioContext();
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.type = 'sine';
            oscillator.frequency.value = type === 'chat' ? 740 : 880;
            gain.gain.setValueAtTime(0.18, context.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, context.currentTime + 0.3);
            oscillator.onended = () => context.close();
            oscillator.start();
            oscillator.stop(context.currentTime + 0.3);
        } catch (error) {
            console.debug('Notification sound was unavailable:', error);
        }
    },

    showFormMessage(element, message, type = '') {
        if (!element) return;
        element.textContent = message;
        element.classList.toggle('success', type === 'success');
        element.classList.toggle('error', type === 'error');
    },

    updateScrollShade() {
        const shade = Math.max(0, Math.min(window.scrollY / 600, 1));
        document.body.style.setProperty('--scroll-shade', shade * 100 + '%');
    },

    applyTheme(theme, storage = this.storage, persist = true) {
        const themeSelect = document.getElementById('themeSelect');
        const options = Array.from(themeSelect.options);
        const option = options.find(option => option.value === theme)
            || options.find(option => option.value === 'dark');
        const selectedTheme = option.value;
        const isDark = option.dataset.colorScheme === 'dark';

        document.body.dataset.theme = selectedTheme;
        this.updateScrollShade();
        document.body.classList.toggle('dark-theme', isDark);
        themeSelect.value = selectedTheme;
        const browserTheme = document.querySelector('meta[name="theme-color"]');
        if (browserTheme) {
            browserTheme.content = getComputedStyle(document.body).getPropertyValue('--sidebar-color').trim();
        }
        if (storage && persist) {
            const settings = storage.get('settings', {});
            settings.theme = selectedTheme;
            storage.set('settings', settings);
        }
        const icon = document.getElementById('themeToggleIcon');
        const label = document.getElementById('themeToggleLabel');
        const button = document.getElementById('themeToggle');
        const switchingToDark = !isDark;
        if (icon) icon.textContent = switchingToDark ? '☾' : '☀';
        if (label) label.textContent = this.text(switchingToDark ? 'themeSwitchToDark' : 'themeSwitchToLight');
        if (button) {
            button.setAttribute('aria-pressed', String(isDark));
            button.setAttribute('aria-label', this.text(switchingToDark ? 'themeSwitchToDark' : 'themeSwitchToLight'));
        }
    },

    bindOnboarding() {
        const welcomeModal = document.getElementById('welcomeModal');
        const tutorialModal = document.getElementById('tutorialModal');
        const dismissWelcome = () => {
            welcomeModal.classList.add('hidden');
            localStorage.setItem('lumaWelcomeSeen', 'true');
        };
        document.getElementById('closeWelcome').addEventListener('click', dismissWelcome);
        document.getElementById('welcomeExplore').addEventListener('click', dismissWelcome);
        document.getElementById('welcomeCreateAccount').addEventListener('click', () => {
            dismissWelcome();
            document.querySelector('.tab-btn[data-tab="profile"]')?.click();
            document.getElementById('profileName').focus();
        });
        document.getElementById('closeTutorial').addEventListener('click', () => this.finishTutorial());
        document.getElementById('tutorialSkip').addEventListener('click', () => this.finishTutorial());
        document.getElementById('tutorialPrevious').addEventListener('click', () => {
            this.tutorialStep = Math.max(0, this.tutorialStep - 1);
            this.renderTutorialStep();
        });
        document.getElementById('tutorialNext').addEventListener('click', () => {
            if (this.tutorialStep >= 4) {
                this.finishTutorial();
                return;
            }
            this.tutorialStep += 1;
            this.renderTutorialStep();
        });
        [welcomeModal, tutorialModal].forEach(modal => {
            modal.addEventListener('click', event => {
                if (event.target !== modal) return;
                if (modal === welcomeModal) dismissWelcome();
                else this.finishTutorial();
            });
        });
    },

    startTutorial(force = false) {
        if (!force && this.storage.get('tutorialCompleted', false)) return;
        this.tutorialStep = 0;
        this.tutorialActive = true;
        document.getElementById('tutorialModal').classList.remove('hidden');
        this.renderTutorialStep();
    },

    renderTutorialStep() {
        const keys = [
            'tutorialDashboard',
            'tutorialExams',
            'tutorialResources',
            'tutorialCommunity',
            'tutorialSettings'
        ];
        document.getElementById('tutorialStepText').textContent = this.text(keys[this.tutorialStep]);
        document.getElementById('tutorialProgress').textContent = `${this.tutorialStep + 1} / ${keys.length}`;
        document.getElementById('tutorialPrevious').disabled = this.tutorialStep === 0;
        document.getElementById('tutorialNext').textContent = this.text(
            this.tutorialStep === keys.length - 1 ? 'finishTutorial' : 'next'
        );
    },

    finishTutorial() {
        document.getElementById('tutorialModal').classList.add('hidden');
        this.tutorialActive = false;
        if (PortalBackend.user) this.storage.set('tutorialCompleted', true);
    },

    showWelcomeIfNeeded() {
        if (!PortalBackend.user && localStorage.getItem('lumaWelcomeSeen') !== 'true') {
            document.getElementById('welcomeModal').classList.remove('hidden');
        }
    },

    refreshDynamicLabels() {
        const user = PortalBackend.user;
        const configured = PortalBackend.configured;
        document.getElementById('chatConnection').textContent =
            this.text(user ? 'connected' : (configured ? 'signInToChat' : 'setupRequired'));
        document.querySelector('.chat-note').textContent = this.text(
            user ? 'communityRespect' : (configured ? 'signInToChatNote' : 'communitySetupNote')
        );
        document.getElementById('sidebarAccountState').textContent = this.text(
            user ? 'cloudSynced' : (configured ? 'signInToSync' : 'localProgress')
        );
        document.querySelector('#syncStatus > span:last-child').textContent = this.text(
            user ? 'cloudSyncOn' : (configured ? 'signInToSync' : 'deviceOnly')
        );
        document.getElementById('authHeading').textContent = this.text(
            user ? 'accountSettings' : (this.authMode === 'signup' ? 'createAccount' : 'signIn')
        );
        this.applyTheme(this.storage.get('settings', {}).theme, this.storage, false);
        if (!user) {
            document.getElementById('authSubmit').textContent = this.text(
                this.authMode === 'signup' ? 'createAccount' : 'signIn'
            );
            document.getElementById('authModeToggle').textContent = this.text(
                this.authMode === 'signup' ? 'alreadyHaveAccount' : 'noAccount'
            );
        }
        document.getElementById('showVideoForm').textContent = this.text('addVideo');
        document.getElementById('saveVideoButton').textContent = this.text(this.editingVideoId ? 'saveChanges' : 'saveVideo');
        document.getElementById('showExamForm').textContent = this.text('publishExam');
        document.getElementById('publishExamButton').textContent = this.text(this.editingExamId ? 'saveChanges' : 'publishExam');
        document.getElementById('showFileForm').textContent = this.text('addFile');
        document.getElementById('uploadSharedFile').textContent = this.text(this.editingFile ? 'saveChanges' : 'uploadFile');
    },

    init(storage) {
        this.storage = storage;
        this.videos = this.storage.get('videos', []);
        this.exams = this.storage.get('exams', []);
        StudyHome.init();
        this.bindVideoControls();
        this.bindContentManagement();
        this.bindProfileForm();
        this.bindAnnouncements();
        this.bindChat();
        this.bindOnboarding();
        this.bindVideoModal();
        document.getElementById('ownerUngradedOnly').addEventListener('change', () => this.renderOwnerLearners());
        this.bindFileModal();
        this.populateSubjects();
        this.renderVideos();
        this.renderExams();
        this.renderExamResults();
        this.updateDashboard();
        this.setPage('dashboard');
        this.updateDate();
        this.syncProfileDisplay();
        this.renderAnnouncements();
        this.renderNotifications([]);
        document.getElementById('notificationToggle')?.addEventListener('click', () => {
            this.markNotificationsRead();
            document.querySelector('.tab-btn[data-tab="dashboard"]')?.click();
            window.setTimeout(() => {
                document.getElementById('notificationsPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 0);
        });
        document.getElementById('markNotificationsRead')?.addEventListener('click', () => this.markNotificationsRead());
        document.getElementById('videoSubjectFilter')?.addEventListener('change', () => this.renderVideos());
        window.PortalBackend.init(this, storage);
    },

    setPage(tab) {
        this.currentTab = tab;
        if (tab === 'tools' && !document.getElementById('tool-progress').hidden) window.studyTools?.renderFocusLeaderboard();
        if (tab === 'dashboard') StudyHome.render();
        document.querySelector('.tab-navigation [data-tab="videos"]').classList.toggle('active', tab === 'videos' || tab === 'files');
        if (tab === 'exams' && PortalBackend.user && !this.examResultsRefresh) {
            this.examResultsRefresh = Promise.all([
                PortalBackend.loadExamResults({ refreshLanguage: false }),
                PortalBackend.isAdmin() ? PortalBackend.loadOwnerExamResults() : null
            ])
                .catch(error => console.error('Exam result refresh failed:', error))
                .finally(() => { this.examResultsRefresh = null; });
        }
        if (tab === 'community' && this.chatNeedsInitialScroll) {
            window.requestAnimationFrame(() => {
                if (this.currentTab !== 'community' || !this.chatNeedsInitialScroll) return;
                const container = document.getElementById('chatMessages');
                container.scrollTop = container.scrollHeight;
                this.chatNeedsInitialScroll = false;
            });
        }
        const pageTitle = document.getElementById('pageTitle');
        const pageDescription = document.getElementById('pageDescription');
        const titleKey = tab === 'dashboard' ? 'dashboard' : tab;
        const descriptionKeys = {
            dashboard: 'dashboardIntro',
            community: 'communityIntro',
            videos: 'videosIntro',
            exams: 'examIntro',
            files: 'filesIntro',
            profile: 'profileIntro',
            tools: 'toolsIntro'
        };
        if (pageTitle) pageTitle.textContent = this.text(titleKey);
        if (pageDescription) pageDescription.textContent = this.text(descriptionKeys[tab] || 'dashboardIntro');
    },

    updateDate() {
        const node = document.getElementById('todayLabel');
        if (!node) return;
        const lang = this.storage.get('language', 'ar');
        node.textContent = new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en', {
            weekday: 'short',
            month: 'short',
            day: 'numeric'
        }).format(new Date());
    },

    populateSubjects() {
        const subjects = this.storage.get('subjects', DEFAULT_SUBJECTS);
        ['videoSubjectInput', 'videoSubjectFilter', 'fileSubjectInput', 'filesSubjectFilter', 'examsSubjectFilter'].forEach(id => {
            const select = document.getElementById(id);
            if (!select) return;
            const previous = select.value;
            const allOption = id.endsWith('SubjectFilter');
            select.replaceChildren();
            if (allOption) {
                const option = document.createElement('option');
                option.value = 'all';
                option.textContent = this.text('allSubjects');
                select.appendChild(option);
            }
            subjects.forEach(subject => {
                const option = document.createElement('option');
                option.value = subject;
                option.textContent = this.subjectName(subject);
                select.appendChild(option);
            });
            if ([...select.options].some(option => option.value === previous)) select.value = previous;
        });
    },

    createAdminButton(labelKey, handler) {
        const button = document.createElement('button');
        button.className = 'btn btn-secondary admin-item-button';
        button.type = 'button';
        button.textContent = this.text(labelKey);
        button.addEventListener('click', handler);
        return button;
    },

    selectSubject(select, subject) {
        if (![...select.options].some(option => option.value === subject)) {
            const option = document.createElement('option');
            option.value = subject;
            option.textContent = subject;
            select.appendChild(option);
        }
        select.value = subject;
    },

    bindVideoControls() {
        const form = document.getElementById('videoAdminForm');
        document.getElementById('showVideoForm')?.addEventListener('click', () => {
            this.clearVideoForm();
            form?.classList.remove('hidden');
            document.getElementById('videoTitleInput')?.focus();
        });
        document.getElementById('cancelVideoButton')?.addEventListener('click', () => {
            form?.classList.add('hidden');
            this.clearVideoForm();
        });
        document.getElementById('saveVideoButton')?.addEventListener('click', () => this.saveVideo());
        document.getElementById('videoUrlInput')?.addEventListener('change', () => this.loadVideoTitle());
        document.getElementById('videoUrlInput')?.addEventListener('keydown', event => {
            if (event.key === 'Enter') this.saveVideo();
        });
    },

    bindContentManagement() {
        const examForm = document.getElementById('examAdminForm');
        const fileForm = document.getElementById('fileAdminForm');
        document.getElementById('showExamForm')?.addEventListener('click', () => this.openNewExamForm());
        document.getElementById('cancelExamButton')?.addEventListener('click', () => this.closeExamForm());
        document.getElementById('publishExamButton')?.addEventListener('click', () => this.publishExam());
        document.getElementById('addEssayQuestion').addEventListener('click', () => {
            const editor = document.getElementById('examJsonText');
            const prompt = document.getElementById('newEssayPrompt');
            const message = document.getElementById('examFormMessage');
            if (!prompt.value.trim()) return;
            try {
                const exam = editor.value.trim() ? JSON.parse(editor.value) : { title: '', questions: [] };
                if (!Array.isArray(exam?.questions)) throw new Error();
                exam.questions.push({ type: 'essay', text: prompt.value.trim() });
                editor.value = JSON.stringify(exam, null, 2);
                prompt.value = '';
                this.showFormMessage(message, this.text('essayQuestionAdded'), 'success');
            } catch {
                this.showFormMessage(message, this.text('invalidExamFile'), 'error');
            }
        });
        document.getElementById('attachExamImage').addEventListener('click', async event => {
            const button = event.currentTarget;
            const editor = document.getElementById('examJsonText');
            const fileInput = document.getElementById('examImageFile');
            const source = editor.value;
            const questionNumber = Number(document.getElementById('examImageQuestion').value);
            const message = document.getElementById('examFormMessage');
            button.disabled = true;
            try {
                const exam = JSON.parse(source);
                const question = exam.questions?.[questionNumber - 1];
                if (!question || !fileInput.files[0]) throw new Error(this.text('chooseExamImage'));
                const image = await StudyImages.read(fileInput.files[0]);
                if (editor.value !== source) throw new Error(this.text('examChanged'));
                question.image = image;
                editor.value = JSON.stringify(exam, null, 2);
                fileInput.value = '';
                this.showFormMessage(message, this.text('examImageAttached'), 'success');
            } catch (error) {
                this.showFormMessage(message, error instanceof SyntaxError ? this.text('invalidExamFile') : error.message, 'error');
            } finally {
                button.disabled = false;
            }
        });
        document.getElementById('examJsonInput')?.addEventListener('change', async event => {
            const file = event.target.files[0];
            if (file) document.getElementById('examJsonText').value = await file.text();
        });
        document.getElementById('showFileForm')?.addEventListener('click', () => this.openNewFileForm());
        document.getElementById('cancelFileForm')?.addEventListener('click', () => this.closeFileForm());
        document.getElementById('uploadSharedFile')?.addEventListener('click', () => this.uploadSharedFile());
    },

    openNewExamForm() {
        this.editingExamId = null;
        document.getElementById('examAdminForm').classList.remove('hidden');
        document.getElementById('examJsonInput').value = '';
        document.getElementById('examJsonText').value = '';
        document.getElementById('examDueDateInput').value = '';
        document.getElementById('publishExamButton').textContent = this.text('publishExam');
        document.getElementById('examFormMessage').textContent = '';
    },

    closeExamForm() {
        this.editingExamId = null;
        document.getElementById('examAdminForm').classList.add('hidden');
        document.getElementById('examJsonInput').value = '';
        document.getElementById('examJsonText').value = '';
        document.getElementById('examDueDateInput').value = '';
        document.getElementById('publishExamButton').textContent = this.text('publishExam');
    },

    openNewFileForm() {
        this.editingFile = null;
        document.getElementById('fileAdminForm').classList.remove('hidden');
        document.getElementById('fileTitleInput').value = '';
        document.getElementById('fileSubjectInput').selectedIndex = 0;
        document.getElementById('sharedFileInput').value = '';
        document.getElementById('uploadSharedFile').textContent = this.text('uploadFile');
        document.getElementById('fileFormMessage').textContent = '';
    },

    closeFileForm() {
        this.editingFile = null;
        document.getElementById('fileAdminForm').classList.add('hidden');
        document.getElementById('fileTitleInput').value = '';
        document.getElementById('sharedFileInput').value = '';
        document.getElementById('uploadSharedFile').textContent = this.text('uploadFile');
    },

    async publishExam() {
        const message = document.getElementById('examFormMessage');
        const file = document.getElementById('examJsonInput').files[0];
        const jsonText = document.getElementById('examJsonText').value.trim() || (file ? await file.text() : '');
        if (!PortalBackend.configured || !PortalBackend.isAdmin()) {
            message.textContent = this.text('ownerOnly');
            return;
        }
        if (!jsonText) {
            message.textContent     = this.text('chooseExamFile');
            return;
        }
        try {
            const exam = JSON.parse(jsonText);
            if (!window.quizEngine.isValidQuiz(exam) || !exam.title.trim()) {
                throw new Error(this.text('invalidExamFile'));
            }
            const dueValue = document.getElementById('examDueDateInput').value;
            exam.subject = exam.subject || document.getElementById('quizSubject').value || DEFAULT_SUBJECTS[0];
            exam.dueDate = dueValue ? new Date(dueValue).toISOString() : null;
            const editing = Boolean(this.editingExamId);
            const published = editing
                ? await PortalBackend.updateExam(this.editingExamId, exam)
                : await PortalBackend.publishExam(exam);
            this.exams = [published, ...this.exams.filter(existing => existing.id !== published.id)];
            this.renderExams();
            this.updateDashboard();
            this.closeExamForm();
            message.textContent = this.text(editing ? 'examUpdated' : 'examPublished');
        } catch (error) {
            message.textContent = error.message;
            console.error('Exam publishing failed:', error);
        }
    },

    editExam(exam) {
        this.editingExamId = exam.id;
        document.getElementById('examAdminForm').classList.remove('hidden');
        document.getElementById('examJsonInput').value = '';
        document.getElementById('examJsonText').value = JSON.stringify({
            title: exam.title,
            description: exam.description || '',
            questions: exam.questions
        }, null, 2);
        document.getElementById('examDueDateInput').value = exam.dueDate
            ? new Date(new Date(exam.dueDate).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)
            : '';
        const subjectSelect = document.getElementById('quizSubject');
        this.selectSubject(subjectSelect, exam.subject || DEFAULT_SUBJECTS[0]);
        document.getElementById('publishExamButton').textContent = this.text('saveChanges');
        document.getElementById('examFormMessage').textContent = '';
        document.getElementById('examJsonText').focus();
    },

    async deleteExam(exam) {
        if (!window.confirm(this.text('confirmDeleteExam'))) return;
        try {
            await PortalBackend.deleteExam(exam.id);
            this.exams = this.exams.filter(item => item.id !== exam.id);
            this.renderExams();
            this.updateDashboard();
        } catch (error) {
            this.showBackendError(error.message);
            console.error('Exam deletion failed:', error);
        }
    },

    async uploadSharedFile() {
        const message = document.getElementById('fileFormMessage');
        const file = document.getElementById('sharedFileInput').files[0];
        const title = document.getElementById('fileTitleInput').value.trim();
        const editing = this.editingFile;
        const allowedTypes = new Set([
            'application/pdf', 'text/plain', 'text/markdown',
            'image/png', 'image/jpeg', 'image/gif'
        ]);
        if (!PortalBackend.configured || !PortalBackend.isAdmin()) {
            message.textContent = this.text('ownerOnly');
            return;
        }
        if ((!file && !editing) || !title) {
            message.textContent = this.text('fileDetailsRequired');
            return;
        }
        if (file && !allowedTypes.has(file.type)) {
            message.textContent = this.text('unsupportedFileType');
            return;
        }
        const button = document.getElementById('uploadSharedFile');
        button.disabled = true;
        try {
            const subject = document.getElementById('fileSubjectInput').value;
            if (editing) {
                await PortalBackend.updateFile(editing.id, { file, subject, title });
            } else {
                await PortalBackend.uploadFile(file, subject, title);
            }
            this.closeFileForm();
            message.textContent = this.text(editing ? 'fileUpdated' : 'fileUploaded');
        } catch (error) {
            message.textContent = error.message;
            console.error('File upload failed:', error);
        } finally {
            button.disabled = false;
        }
    },

    editFile(file) {
        this.editingFile = file;
        document.getElementById('fileAdminForm').classList.remove('hidden');
        document.getElementById('fileTitleInput').value = file.name;
        this.selectSubject(document.getElementById('fileSubjectInput'), file.subject || DEFAULT_SUBJECTS[0]);
        document.getElementById('sharedFileInput').value = '';
        document.getElementById('uploadSharedFile').textContent = this.text('saveChanges');
        document.getElementById('fileFormMessage').textContent = '';
        document.getElementById('fileTitleInput').focus();
    },

    async deleteFile(file) {
        if (!window.confirm(this.text('confirmDeleteFile'))) return;
        try {
            await PortalBackend.deleteFile(file.id);
        } catch (error) {
            this.showBackendError(error.message);
            console.error('File deletion failed:', error);
        }
    },

    youtubeId(value) {
        try {
            const url = new URL(value);
            if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtu.be'].includes(url.hostname)) return null;
            const id = url.hostname.includes('youtu.be')
                ? url.pathname.slice(1).split('/')[0]
                : url.searchParams.get('v') || url.pathname.match(/^\/(?:embed|shorts)\/([^/?]+)/)?.[1];
            return id && /^[\w-]{11}$/.test(id) ? id : null;
        } catch {
            return null;
        }
    },

    async fetchYouTubeTitle(videoId) {
        const videoUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
        const endpoint = new URL('https://www.youtube.com/oembed');
        endpoint.searchParams.set('url', videoUrl);
        endpoint.searchParams.set('format', 'json');
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 10000);
        try {
            const response = await fetch(endpoint, { signal: controller.signal });
            if (!response.ok) throw new Error(`YouTube title lookup failed (${response.status}).`);
            const metadata = await response.json();
            const title = typeof metadata.title === 'string' ? metadata.title.trim() : '';
            if (!title) throw new Error('YouTube did not return a video title.');
            return title;
        } finally {
            window.clearTimeout(timeout);
        }
    },

    async loadVideoTitle() {
        const url = document.getElementById('videoUrlInput').value.trim();
        const videoId = this.youtubeId(url);
        const titleInput = document.getElementById('videoTitleInput');
        const message = document.getElementById('videoFormMessage');
        titleInput.value = '';
        if (!videoId) return;
        message.textContent = this.text('fetchingVideoTitle');
        try {
            titleInput.value = await this.fetchYouTubeTitle(videoId);
            message.textContent = this.text('videoTitleLoaded');
        } catch (error) {
            message.textContent = this.text('videoTitleUnavailable');
            console.error('YouTube title lookup failed:', error);
        }
    },

    async saveVideo() {
        const url = document.getElementById('videoUrlInput').value.trim();
        const videoId = this.youtubeId(url);
        const message = document.getElementById('videoFormMessage');
        if (!videoId) {
            message.textContent = this.text('invalidYoutube');
            return;
        }
        if (!PortalBackend.configured || !PortalBackend.isAdmin()) {
            message.textContent = this.text('ownerOnly');
            return;
        }
        const saveButton = document.getElementById('saveVideoButton');
        saveButton.disabled = true;
        const editing = Boolean(this.editingVideoId);
        let title;
        try {
            message.textContent = this.text('fetchingVideoTitle');
            title = await this.fetchYouTubeTitle(videoId);
        } catch (error) {
            message.textContent = this.text('videoTitleUnavailable');
            console.error('YouTube title lookup failed:', error);
            saveButton.disabled = false;
            return;
        }
        document.getElementById('videoTitleInput').value = title;
        const video = {
            title,
            videoId,
            subject: document.getElementById('videoSubjectInput').value || DEFAULT_SUBJECTS[0],
            addedAt: new Date().toISOString()
        };
        let record;
        try {
            record = editing
                ? await PortalBackend.updateVideo(this.editingVideoId, video)
                : await PortalBackend.publishVideo(video);
        } catch (error) {
            message.textContent = error.message;
            console.error(editing ? 'Video update failed:' : 'Video publishing failed:', error);
            saveButton.disabled = false;
            return;
        } finally {
            saveButton.disabled = false;
        }
        this.videos = editing
            ? this.videos.map(item => item.id === record.id ? record : item)
            : [record, ...this.videos];
        this.renderVideos();
        this.updateDashboard();
        this.clearVideoForm();
        message.textContent = this.text(editing ? 'videoUpdated' : 'videoPublished');
    },

    editVideo(video) {
        this.editingVideoId = video.id;
        document.getElementById('videoAdminForm').classList.remove('hidden');
        document.getElementById('videoTitleInput').value = video.title;
        document.getElementById('videoUrlInput').value = `https://www.youtube.com/watch?v=${video.videoId}`;
        this.selectSubject(document.getElementById('videoSubjectInput'), video.subject || DEFAULT_SUBJECTS[0]);
        document.getElementById('saveVideoButton').textContent = this.text('saveChanges');
        document.getElementById('videoFormMessage').textContent = '';
        document.getElementById('videoTitleInput').focus();
    },

    async deleteVideo(video) {
        if (!window.confirm(this.text('confirmDeleteVideo'))) return;
        try {
            await PortalBackend.deleteVideo(video.id);
            this.videos = this.videos.filter(item => item.id !== video.id);
            this.renderVideos();
            this.updateDashboard();
        } catch (error) {
            this.showBackendError(error.message);
            console.error('Video deletion failed:', error);
        }
    },

    clearVideoForm() {
        this.editingVideoId = null;
        document.getElementById('videoTitleInput').value = '';
        document.getElementById('videoUrlInput').value = '';
        document.getElementById('videoFormMessage').textContent = '';
        document.getElementById('saveVideoButton').textContent = this.text('saveVideo');
    },

    renderVideos() {
        const grid = document.getElementById('videoGrid');
        const filter = document.getElementById('videoSubjectFilter')?.value || 'all';
        const query = StudyHome.searchText(document.getElementById('videosSearch').value);
        const list = this.videos.filter(video => (filter === 'all' || video.subject === filter) && StudyHome.searchText(video.title).includes(query));
        if (!grid) return;
        grid.replaceChildren();
        document.getElementById('videoCount').textContent = String(list.length);
        if (!list.length) {
            const emptyState = document.createElement('div');
            emptyState.className = 'empty-state';
            emptyState.innerHTML = `<div class="empty-state-icon">▷</div><h3>${this.escapeHtml(this.text('noVideosYet'))}</h3><p>${this.escapeHtml(this.text('videosSetupText'))}</p>`;
            if (query) emptyState.textContent = this.text('noSearchMatches');
            grid.appendChild(emptyState);
            return;
        }
        list.forEach(video => {
            const article = document.createElement('article');
            article.className = 'video-card';
            const button = document.createElement('button');
            button.className = 'video-card-button';
            button.type = 'button';
            button.setAttribute('aria-label', `${this.text('videos')}: ${video.title}`);
            const thumbnail = document.createElement('div');
            thumbnail.className = 'video-thumbnail';
            const image = document.createElement('img');
            image.src = `https://img.youtube.com/vi/${encodeURIComponent(video.videoId)}/hqdefault.jpg`;
            image.alt = '';
            image.loading = 'lazy';
            const play = document.createElement('span');
            play.className = 'video-play';
            play.textContent = '▶';
            thumbnail.append(image, play);
            const info = document.createElement('div');
            info.className = 'video-card-info';
            const title = document.createElement('strong');
            title.textContent = video.title;
            const subject = document.createElement('span');
            subject.textContent = this.subjectName(video.subject || DEFAULT_SUBJECTS[0]);
            info.append(title, subject);
            button.append(thumbnail, info);
            button.addEventListener('click', () => this.openVideo(video));
            const actions = document.createElement('div');
            actions.className = 'video-study-actions';
            actions.append(StudyHome.saveButton('video', video.videoId, video.title), StudyHome.planButton('video', video.videoId, video.title));
            article.append(button, actions);
            if (PortalBackend.configured && PortalBackend.isAdmin()) {
                const adminActions = document.createElement('div');
                adminActions.className = 'video-admin-actions';
                adminActions.append(
                    this.createAdminButton('edit', () => this.editVideo(video)),
                    this.createAdminButton('delete', () => this.deleteVideo(video))
                );
                article.appendChild(adminActions);
            }
            grid.appendChild(article);
        });
    },

    connectVideoPlayer() {
        const frame = document.getElementById('videoPlayer');
        if (!frame || this.youtubePlayer) return;
        if (window.YT?.Player) {
            this.youtubePlayer = new window.YT.Player(frame, {
                events: {
                    onReady: event => {
                        if (this.youtubePlayer !== event.target) return;
                        this.videoPlayerReady = true;
                        window.videoNotes?.setDuration(event.target.getDuration());
                    },
                    onStateChange: event => {
                        if (this.youtubePlayer !== event.target || !this.videoPlayerReady) return;
                        window.videoNotes?.setDuration(event.target.getDuration());
                        // YouTube states 1 and 2 mean playing and paused. State 0 means ended.
                        if (event.data === 1 || event.data === 2 || event.data === 0) {
                            this.videoPositionActive = true;
                            this.saveVideoPosition();
                        }
                    },
                    onError: event => {
                        if (this.youtubePlayer !== event.target) return;
                        this.videoPlayerReady = false;
                        window.videoNotes?.setDuration(0);
                        this.showVideoPlaybackError(event.data === 153 ? 'videoReferrerRequired' : 'videoEmbedUnavailable');
                    }
                }
            });
            return;
        }

        // The iframe plays on its own while YouTube loads its timestamp controls.
        if (document.getElementById('youtubePlayerApi')) return;
        const script = document.createElement('script');
        script.id = 'youtubePlayerApi';
        script.src = 'https://www.youtube.com/iframe_api';
        window.onYouTubeIframeAPIReady = () => this.connectVideoPlayer();
        script.onerror = () => script.remove();
        document.head.appendChild(script);
    },

    showVideoPlaybackError(key) {
        const message = document.getElementById('videoPlaybackError');
        message.textContent = key ? this.text(key) : '';
        message.classList.toggle('hidden', !key);
    },

    getVideoTimestamp() {
        if (!this.videoPlayerReady) return null;
        const seconds = this.youtubePlayer.getCurrentTime();
        return Number.isFinite(seconds) && seconds >= 0 ? Math.floor(seconds) : null;
    },

    videoPositionKey(video) {
        return 'luma-video-position:' + this.storage.getStoragePrefix() + ':' + video.videoId;
    },

    getSavedVideoPosition(key) {
        try {
            const seconds = Number(localStorage.getItem(key));
            return Number.isFinite(seconds) && seconds >= 0 ? Math.floor(seconds) : 0;
        } catch {
            return 0;
        }
    },

    saveVideoPosition() {
        if (!this.videoPositionActive || !this.videoPlayerReady || !this.currentVideo) return;
        const key = this.videoPositionKey(this.currentVideo);
        if (key !== this.activeVideoPositionKey) return;
        const seconds = this.youtubePlayer.getPlayerState() === 0 ? 0 : this.getVideoTimestamp();
        if (seconds === null) return;
        try {
            if (seconds === this.getSavedVideoPosition(key)) return;
            if (seconds === 0) localStorage.removeItem(key);
            else localStorage.setItem(key, String(seconds));
        } catch {
            // Playback can continue when browser storage is unavailable.
        }
    },

    removeVideoPlayer() {
        this.saveVideoPosition();
        this.videoPositionActive = false;
        this.activeVideoPositionKey = null;
        this.videoPlayerReady = false;
        window.videoNotes?.setDuration(0);
        this.youtubePlayer?.destroy();
        this.youtubePlayer = null;
        document.getElementById('videoPlayer')?.remove();
    },

    openVideo(video, seconds) {
        StudyHome.remember({ kind: "video", id: video.videoId, title: video.title });
        const modal = document.getElementById('videoModal');
        const positionKey = this.videoPositionKey(video);
        const start = Number.isFinite(seconds)
            ? Math.max(0, Math.floor(seconds))
            : this.getSavedVideoPosition(positionKey);
        const videoId = encodeURIComponent(video.videoId);
        const sameVideo = this.currentVideo?.videoId === video.videoId && this.currentVideo?.id === video.id;
        const youtubeLink = document.getElementById('watchOnYoutube');
        youtubeLink.href = `https://www.youtube.com/watch?v=${videoId}${start ? '&t=' + start : ''}`;
        if (sameVideo && this.videoPlayerReady) {
            this.youtubePlayer.seekTo(start, true);
            return;
        }

        this.removeVideoPlayer();
        this.currentVideo = video;
        this.activeVideoPositionKey = positionKey;
        const template = document.getElementById('videoPlayerTemplate');
        const frame = document.importNode(template.content.firstElementChild, false);
        frame.title = this.text('youtubePlayer');
        const parameters = new URLSearchParams({ autoplay: '1', enablejsapi: '1', playsinline: '1' });
        if (start) parameters.set('start', String(start));
        if (['http:', 'https:'].includes(window.location.protocol)) {
            parameters.set('origin', window.location.origin);
        }
        this.showVideoPlaybackError('');
        if (parameters.has('origin')) {
            frame.src = 'https://www.youtube.com/embed/' + videoId + '?' + parameters;
            template.after(frame);
        } else {
            this.showVideoPlaybackError('videoReferrerRequired');
        }
        document.getElementById('videoModalTitle').textContent = video.title;
        modal.classList.remove('hidden');
        if (!sameVideo) {
            window.videoNotes?.showVideo(video);
            modal.querySelector('.video-modal-close').focus();
        }
        this.connectVideoPlayer();
        const watched = this.storage.get('watchedVideos', []);
        if (video.id && !watched.includes(video.id)) {
            watched.push(video.id);
            this.storage.set('watchedVideos', watched);
            this.updateDashboard();
        }
    },

    bindVideoModal() {
        const modal = document.getElementById('videoModal');
        const close = () => {
            modal.classList.add('hidden');
            this.removeVideoPlayer();
            this.currentVideo = null;
            StudyHome.render();
            window.videoNotes?.showVideo(null);
        };
        window.setInterval(() => this.saveVideoPosition(), 5000);
        window.addEventListener('pagehide', () => this.saveVideoPosition());
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) this.saveVideoPosition();
        });
        document.getElementById('closeVideoModal')?.addEventListener('click', close);
        modal?.addEventListener('click', event => {
            if (event.target === modal) close();
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !modal.classList.contains('hidden')) close();
        });
    },

    bindFileModal() {
        const modal = document.getElementById('fileViewerModal');
        const close = () => {
            modal.classList.add('hidden');
            StudyHome.closeDocument();
            document.getElementById('fileViewer').src = 'about:blank';
            StudyHome.render();
        };
        document.getElementById('closeFileViewer')?.addEventListener('click', close);
        modal?.addEventListener('click', event => {
            if (event.target === modal) close();
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !modal.classList.contains('hidden')) close();
        });
    },

    addExam(quiz, subject) {
        if (!quiz || !Array.isArray(quiz.questions) || !quiz.questions.length) return;
        const exams = this.exams;
        const existing = exams.find(exam => exam.title === quiz.title);
        const record = {
            id: existing?.id || `exam-${Date.now()}`,
            title: quiz.title || this.text('exams'),
            description: quiz.description || '',
            subject: quiz.subject || subject || DEFAULT_SUBJECTS[0],
            dueDate: quiz.dueDate || quiz.scheduledAt || null,
            questions: quiz.questions
        };
        const nextExams = existing
            ? exams.map(exam => exam.id === existing.id ? record : exam)
            : [record, ...exams];
        this.exams = nextExams;
        this.storage.set('exams', nextExams);
        this.renderExams();
        this.renderExamResults();
        this.updateDashboard();
    },

    renderExams() {
        const container = document.getElementById('examCatalog');
        if (!container) return;
        const subject = document.getElementById('examsSubjectFilter').value;
        const exams = this.exams.filter(exam => !subject || subject === 'all' || (exam.subject || DEFAULT_SUBJECTS[0]) === subject);
        container.replaceChildren();
        if (!exams.length) {
            const empty = document.createElement('p');
            empty.className = 'empty-inline';
            empty.textContent = this.text('noExams');
            container.appendChild(empty);
            return;
        }
        const draft = StudyHome.examDraft();
        exams.forEach(exam => {
            const card = document.createElement('article');
            card.className = 'exam-card';
            card.dataset.examIndex = String(this.exams.indexOf(exam));
            const info = document.createElement('div');
            const heading = document.createElement('h3');
            heading.textContent = exam.title;
            const description = document.createElement('p');
            description.textContent = exam.description || this.subjectName(exam.subject || DEFAULT_SUBJECTS[0]);
            const count = document.createElement('small');
            count.textContent = `${exam.questions.length} ${this.text('questions')}`;
            info.append(heading, description, count);
            const start = document.createElement('button');
            start.className = 'btn btn-primary';
            start.type = 'button';
            const saved = StudyHome.draftFor(exam, draft);
            start.textContent = saved ? this.text('continueQuestion') + ' ' + (saved.index + 1) : this.text('startExam');
            start.addEventListener('click', () => {
                if (!window.quizEngine) return;
                window.quizEngine.startQuiz(exam, StudyHome.draftFor(exam), exam.subject || DEFAULT_SUBJECTS[0]);
            });
            card.append(info, start);
            if (exam.id) card.append(StudyHome.planButton('exam', exam.id, exam.title));
            if (PortalBackend.configured && PortalBackend.user) {
                const leaderboardButton = document.createElement('button');
                leaderboardButton.className = 'btn btn-secondary';
                leaderboardButton.type = 'button';
                leaderboardButton.textContent = this.text('leaderboard');
                leaderboardButton.setAttribute('aria-expanded', 'false');
                leaderboardButton.addEventListener('click', async () => {
                    let panel = card.querySelector('.leaderboard-panel');
                    if (panel) {
                        const expanded = !panel.classList.contains('hidden');
                        panel.classList.toggle('hidden', expanded);
                        leaderboardButton.setAttribute('aria-expanded', String(!expanded));
                        return;
                    }
                    panel = document.createElement('div');
                    panel.className = 'leaderboard-panel';
                    const heading = document.createElement('h4');
                    heading.textContent = this.text('leaderboardFor', { title: exam.title });
                    const averageLabel = document.createElement('span');
                    averageLabel.className = 'form-hint';
                    averageLabel.textContent = this.text('averageScore');
                    const status = document.createElement('p');
                    status.className = 'empty-inline';
                    status.textContent = this.text('leaderboardLoading');
                    panel.append(heading, averageLabel, status);
                    card.appendChild(panel);
                    leaderboardButton.setAttribute('aria-expanded', 'true');
                    try {
                        const leaders = await PortalBackend.loadExamLeaderboard(exam.id);
                        panel.replaceChildren(heading, averageLabel);
                        if (!leaders.length) {
                            status.textContent = this.text('noLeaderboardEntries');
                            panel.appendChild(status);
                            return;
                        }
                        leaders.forEach((leader, index) => {
                            const row = document.createElement('div');
                            row.className = 'leaderboard-row';
                            const name = document.createElement('span');
                            name.textContent = leader.display_name;
                            const score = document.createElement('strong');
                            score.textContent = `${new Intl.NumberFormat(
                                this.storage.get('language', 'ar') === 'ar' ? 'ar' : 'en',
                                { maximumFractionDigits: 2 }
                            ).format(Number(leader.average_score) || 0)}%`;
                            score.setAttribute('aria-label', `${this.text('averageScore')}: ${score.textContent}`);
                            const rank = document.createElement('span');
                            rank.textContent = `${this.text('rank')} ${index + 1}`;
                            row.append(rank, name, score);
                            panel.appendChild(row);
                        });
                    } catch (error) {
                        status.textContent = this.text('leaderboardLoadFailed');
                        panel.appendChild(status);
                        console.error('Exam leaderboard loading failed:', error);
                    }
                });
                card.appendChild(leaderboardButton);
            }
            if (PortalBackend.configured && PortalBackend.isAdmin()) {
                const adminActions = document.createElement('div');
                adminActions.className = 'exam-admin-actions';
                adminActions.append(
                    this.createAdminButton('edit', () => this.editExam(exam)),
                    this.createAdminButton('delete', () => this.deleteExam(exam))
                );
                card.appendChild(adminActions);
            }
            container.appendChild(card);
        });
    },

    setOwnerExamResults(results, profiles = []) {
        this.ownerExamResults = Array.isArray(results) ? results : [];
        this.ownerLearnerProfiles = Array.isArray(profiles) ? profiles : [];
        if (!this.ownerLearnerProfiles.some(profile => profile.id === this.selectedOwnerLearnerId)) {
            this.selectedOwnerLearnerId = null;
        }
        this.renderOwnerLearners();
    },

    renderOwnerLearners() {
        const panel = document.getElementById('ownerLearnerGrades');
        const list = document.getElementById('ownerLearnerList');
        const history = document.getElementById('ownerLearnerHistory');
        if (!panel || !list || !history) return;
        const isOwner = PortalBackend.configured && PortalBackend.isAdmin();
        panel.classList.toggle('hidden', !isOwner);
        if (!isOwner) return;
        if (document.getElementById('ownerUngradedOnly').checked) {
            this.renderOwnerLearnerHistory(null, true);
            return;
        }
        if (this.selectedOwnerLearnerId) {
            this.renderOwnerLearnerHistory(this.selectedOwnerLearnerId);
            return;
        }
        list.classList.remove('hidden');
        history.classList.add('hidden');
        list.replaceChildren();
        const learners = new Map(this.ownerLearnerProfiles.map(profile => [profile.id, {
            id: profile.id,
            name: profile.display_name || this.text('guest'),
            scores: []
        }]));
        this.ownerExamResults.forEach(result => {
            const learner = learners.get(result.user_id) || {
                id: result.user_id,
                name: result.display_name || result.student_name || this.text('guest'),
                scores: []
            };
            learner.attemptCount = (learner.attemptCount || 0) + 1;
            if ((result.essay_answers || []).length === Object.keys(result.essay_grades || {}).length) {
                learner.scores.push(Number(result.score) || 0);
            }
            learners.set(result.user_id, learner);
        });
        const summaries = [...learners.values()].map(learner => ({
            ...learner,
            average: learner.scores.length
                ? learner.scores.reduce((total, score) => total + score, 0) / learner.scores.length
                : null
        })).sort((left, right) => {
            if (left.average === null) return right.average === null ? left.name.localeCompare(right.name) : 1;
            if (right.average === null) return -1;
            return right.average - left.average || left.name.localeCompare(right.name);
        });
        if (!summaries.length) {
            const empty = document.createElement('p');
            empty.className = 'empty-inline';
            empty.textContent = this.text('noLearners');
            list.appendChild(empty);
            return;
        }
        summaries.forEach(learner => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'owner-learner-row';
            const details = document.createElement('span');
            const name = document.createElement('strong');
            name.textContent = learner.name;
            const attempts = document.createElement('small');
            attempts.textContent = this.text('attemptCount', { count: String(learner.attemptCount || 0) });
            details.append(name, attempts);
            const average = document.createElement('b');
            average.textContent = learner.average === null ? this.text('noAverageYet') : `${new Intl.NumberFormat(
                this.storage.get('language', 'ar') === 'ar' ? 'ar' : 'en',
                { maximumFractionDigits: 2 }
            ).format(learner.average)}%`;
            average.setAttribute('aria-label', `${this.text('overallAverage')}: ${average.textContent}`);
            button.append(details, average);
            button.addEventListener('click', () => this.renderOwnerLearnerHistory(learner.id));
            list.appendChild(button);
        });
    },

    renderOwnerLearnerHistory(userId, ungradedOnly = false) {
        const list = document.getElementById('ownerLearnerList');
        const history = document.getElementById('ownerLearnerHistory');
        const learnerResults = this.ownerExamResults
            .filter(result => result.created_at && (ungradedOnly
                ? (result.essay_answers || []).some(essay => result.essay_grades?.[essay.index] === undefined)
                : result.user_id === userId))
            .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at));
        const learnerName = learnerResults[0]?.display_name
            || learnerResults[0]?.student_name
            || this.ownerLearnerProfiles.find(profile => profile.id === userId)?.display_name
            || this.text('guest');
        if (!ungradedOnly) this.selectedOwnerLearnerId = userId;
        list.classList.add('hidden');
        history.classList.remove('hidden');
        history.replaceChildren();
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'btn btn-secondary';
        back.textContent = this.text('backToLearners');
        back.addEventListener('click', () => {
            this.selectedOwnerLearnerId = null;
            this.renderOwnerLearners();
        });
        const heading = document.createElement('h4');
        heading.className = 'owner-history-heading';
        heading.textContent = `${learnerName} — ${this.text('pastExamAttempts')}`;
        if (ungradedOnly) {
            heading.textContent = this.text('ungradedEssays');
            history.appendChild(heading);
        } else {
            history.append(back, heading);
        }
        if (!learnerResults.length) {
            const empty = document.createElement('p');
            empty.className = 'empty-inline';
            empty.textContent = this.text(ungradedOnly ? 'noUngradedEssays' : 'noLearnerAttempts');
            history.appendChild(empty);
            return;
        }
        const rows = document.createElement('div');
        rows.className = 'exam-results-list';
        learnerResults.forEach(result => {
            const row = document.createElement('div');
            row.className = 'exam-result-row';
            const title = document.createElement('strong');
            const examTitle = result.quiz_title || this.text('examTitle');
            title.textContent = ungradedOnly
                ? (result.display_name || result.student_name || this.text('guest')) + ' · ' + examTitle
                : examTitle;
            const date = document.createElement('time');
            date.dateTime = result.created_at;
            const parsedDate = new Date(result.created_at);
            date.textContent = Number.isNaN(parsedDate.getTime()) ? '' : new Intl.DateTimeFormat(
                this.storage.get('language', 'ar') === 'ar' ? 'ar' : 'en',
                { dateStyle: 'medium' }
            ).format(parsedDate);
            const score = document.createElement('b');
            const essays = result.essay_answers || [];
            const grades = result.essay_grades || {};
            score.textContent = essays.length > Object.keys(grades).length ? this.text('essayPending') : result.score + '%';
            row.append(title, date, score);
            essays.filter(essay => !ungradedOnly || grades[essay.index] === undefined).forEach(essay => {
                const review = document.createElement('section');
                review.className = 'exam-essay-review';
                const prompt = document.createElement('strong');
                prompt.textContent = essay.prompt;
                const answer = document.createElement('p');
                answer.dir = 'auto';
                answer.textContent = essay.answer || this.text('noAnswer');
                const actions = document.createElement('div');
                actions.className = 'exam-essay-actions';
                const status = document.createElement('span');
                status.setAttribute('role', 'status');
                status.textContent = grades[essay.index] === undefined ? this.text('essayUngraded')
                    : this.text(grades[essay.index] ? 'essayMarkedRight' : 'essayMarkedWrong');
                const buttons = [true, false].map(correct => this.createAdminButton(
                    correct ? 'essayRight' : 'essayWrong', async () => {
                        buttons.forEach(button => { button.disabled = true; });
                        try {
                            await PortalBackend.gradeExamEssay(result.id, essay.index, correct);
                            await PortalBackend.loadOwnerExamResults();
                        } catch (error) {
                            status.textContent = error.message;
                            buttons.forEach(button => { button.disabled = false; });
                        }
                    }));
                actions.append(...buttons, status);
                review.append(prompt, answer, actions);
                row.appendChild(review);
            });
            rows.appendChild(row);
        });
        history.appendChild(rows);
    },

    renderExamResults() {
        const container = document.getElementById('examResultsList');
        if (!container) return;
        window.studyTools?.renderProgress();
        const results = [...this.storage.get('quizResults', [])].reverse();
        container.replaceChildren();
        if (!results.length) {
            const empty = document.createElement('p');
            empty.className = 'empty-inline';
            empty.textContent = this.text('noResultsYet');
            container.appendChild(empty);
            return;
        }
        results.forEach(result => {
            const row = document.createElement('div');
            row.className = 'exam-result-row';
            const title = document.createElement('strong');
            title.textContent = result.quizTitle || this.text('exams');
            const date = document.createElement('span');
            const parsedDate = new Date(result.date);
            date.textContent = Number.isNaN(parsedDate.getTime())
                ? ''
                : new Intl.DateTimeFormat(
                    this.storage.get('language', 'ar') === 'ar' ? 'ar' : 'en',
                    { dateStyle: 'medium' }
                ).format(parsedDate);
            const score = document.createElement('b');
            score.textContent = result.pending ? this.text('essayPending') : result.score + '%';
            row.append(title, date, score);
            container.appendChild(row);
        });
    },

    updateDashboard() {
        StudyHome.render();
        const exams = this.storage.get('quizResults', []);
        const watched = this.storage.get('watchedVideos', []);
        const downloaded = this.storage.get('downloadedFiles', []);
        document.getElementById('dashboardExams').textContent = String(exams.length);
        document.getElementById('dashboardVideos').textContent = String(watched.length);
        document.getElementById('dashboardFiles').textContent = String(downloaded.length);
        this.updateDate();
    },

    bindProfileForm() {
        document.getElementById('authForm')?.addEventListener('submit', async event => {
            event.preventDefault();
            const message = document.getElementById('authMessage');
            if (!PortalBackend.configured) {
                this.showFormMessage(message, this.text('accountSetupRequired'), 'error');
                return;
            }
            const name = document.getElementById('profileName').value.trim();
            const email = document.getElementById('profileEmailInput').value.trim();
            const password = document.getElementById('profilePassword').value;
            const submit = document.getElementById('authSubmit');
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                this.showFormMessage(message, this.text('invalidEmail'), 'error');
                return;
            }
            submit.disabled = true;
            this.showFormMessage(message, '');
            try {
                if (this.authMode === 'signup') {
                    await PortalBackend.signUp(name, email, password);
                    document.getElementById('profilePassword').value = '';
                    this.showFormMessage(message, this.text('accountCreated'), 'success');
                } else {
                    await PortalBackend.signIn(email, password);
                    document.getElementById('profilePassword').value = '';
                    this.showFormMessage(message, this.text('signInSuccess'), 'success');
                }
            } catch (error) {
                this.showFormMessage(message, this.authErrorMessage(error), 'error');
                console.error('Account authentication failed:', error);
            } finally {
                submit.disabled = false;
            }
        });
        document.getElementById('authModeToggle')?.addEventListener('click', () => {
            document.getElementById('authForm').classList.remove('hidden');
            this.authMode = this.authMode === 'signup' ? 'signin' : 'signup';
            this.showFormMessage(document.getElementById('authMessage'), '');
            this.refreshDynamicLabels();
            document.querySelector('label[for="profileName"]')?.classList.toggle('hidden', this.authMode === 'signin');
            document.getElementById('profileName').classList.toggle('hidden', this.authMode === 'signin');
            document.getElementById('profileName').required = this.authMode === 'signup';
            document.getElementById('profilePassword').autocomplete = this.authMode === 'signup' ? 'new-password' : 'current-password';
        });
        document.getElementById('profileAvatarFile')?.addEventListener('change', event => {
            const file = event.currentTarget.files[0];
            if (!file) return;
            if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
                this.showFormMessage(
                    document.getElementById('profileEditMessage'),
                    this.text(file.size > 2 * 1024 * 1024 ? 'avatarTooLarge' : 'invalidAvatarType'),
                    'error'
                );
                event.currentTarget.value = '';
                return;
            }
            this.setAvatarImages(URL.createObjectURL(file), document.getElementById('profileDisplayName').textContent, true);
        });
        document.getElementById('profileEditForm')?.addEventListener('submit', async event => {
            event.preventDefault();
            const message = document.getElementById('profileEditMessage');
            const saveButton = event.currentTarget.querySelector('button[type="submit"]');
            saveButton.disabled = true;
            try {
                await PortalBackend.updateProfile({
                    name: document.getElementById('profileEditName').value.trim(),
                    bio: document.getElementById('profileBio').value.trim(),
                    password: document.getElementById('profileNewPassword').value,
                    avatarFile: document.getElementById('profileAvatarFile').files[0] || null
                });
                document.getElementById('profileNewPassword').value = '';
                document.getElementById('profileAvatarFile').value = '';
                this.showFormMessage(message, this.text('profileUpdated'), 'success');
            } catch (error) {
                this.showFormMessage(message, this.authErrorMessage(error), 'error');
                console.error('Profile update failed:', error);
            } finally {
                saveButton.disabled = false;
            }
        });
        document.getElementById('signOutButton')?.addEventListener('click', async () => {
            try {
                await PortalBackend.signOut();
            } catch (error) {
                this.showBackendError(error.message);
                console.error('Sign-out failed:', error);
            }
        });
    },

    setAvatarImages(url, name, isPreview = false) {
        const initial = name.trim().charAt(0).toUpperCase() || 'L';
        document.getElementById('profileAvatarInitial').textContent = initial;
        document.getElementById('sidebarAvatarInitial').textContent = initial;
        const oldPreview = this.avatarPreviewUrl;
        if (oldPreview) URL.revokeObjectURL(oldPreview);
        this.avatarPreviewUrl = isPreview ? url : null;
        [
            document.getElementById('profileAvatarImage'),
            document.getElementById('sidebarAvatarImage')
        ].forEach(image => {
            image.onerror = () => {
                image.classList.add('hidden');
                image.removeAttribute('src');
                image.parentElement.querySelector('span').classList.remove('hidden');
            };
            const initialNode = image.parentElement.querySelector('span');
            if (url) {
                image.src = url;
                image.classList.remove('hidden');
                initialNode.classList.add('hidden');
            } else {
                image.classList.add('hidden');
                image.removeAttribute('src');
                initialNode.classList.remove('hidden');
            }
        });
    },

    bindAnnouncements() {
        const form = document.getElementById('announcementForm');
        const feedback = document.getElementById('announcementFeedback');
        document.getElementById('showAnnouncementForm')?.addEventListener('click', () => {
            form.classList.remove('hidden');
            document.getElementById('announcementTitle').focus();
        });
        document.getElementById('cancelAnnouncement')?.addEventListener('click', () => {
            form.classList.add('hidden');
            form.reset();
            this.showFormMessage(feedback, '');
        });
        form?.addEventListener('submit', async event => {
            event.preventDefault();
            const title = document.getElementById('announcementTitle').value.trim();
            const body = document.getElementById('announcementBody').value.trim();
            const submit = document.getElementById('publishAnnouncement');
            if (!PortalBackend.configured || !PortalBackend.isAdmin()) {
                this.showFormMessage(feedback, this.text('ownerOnly'), 'error');
                return;
            }
            if (!title || !body) {
                this.showFormMessage(feedback, this.text('announcementRequired'), 'error');
                return;
            }
            submit.disabled = true;
            try {
                await PortalBackend.publishAnnouncement({ title, body });
                form.reset();
                form.classList.add('hidden');
                this.showFormMessage(feedback, this.text('announcementPublished'), 'success');
            } catch (error) {
                this.showFormMessage(feedback, error.message, 'error');
                console.error('Announcement publishing failed:', error);
            } finally {
                submit.disabled = false;
            }
        });
    },

    bindChat() {
        document.getElementById('chatForm')?.addEventListener('submit', async event => {
            event.preventDefault();
            const input = document.getElementById('chatInput');
            const body = input.value.trim();
            if (!body || !PortalBackend.user) return;
            const button = event.currentTarget.querySelector('button[type="submit"]');
            button.disabled = true;
            try {
                await PortalBackend.sendChat(body);
                input.value = '';
            } catch (error) {
                this.showBackendError(error.message);
                console.error('Sending chat message failed:', error);
            } finally {
                button.disabled = !PortalBackend.user;
            }
        });
        const input = document.getElementById('chatInput');
        const toggle = document.getElementById('chatEmojiToggle');
        const picker = document.getElementById('chatEmojiPicker');
        const closePicker = (returnFocus = false) => {
            picker.classList.add('hidden');
            toggle.setAttribute('aria-expanded', 'false');
            if (returnFocus) toggle.focus();
        };
        toggle?.addEventListener('click', () => {
            const isOpening = picker.classList.contains('hidden');
            picker.classList.toggle('hidden', !isOpening);
            toggle.setAttribute('aria-expanded', String(isOpening));
            if (isOpening) picker.querySelector('button')?.focus();
        });
        picker?.addEventListener('click', event => {
            const emojiButton = event.target.closest('#chatEmojiPicker button');
            if (!emojiButton) return;
            const emoji = emojiButton.dataset.emoji || emojiButton.textContent.trim();
            const start = input.selectionStart ?? input.value.length;
            const end = input.selectionEnd ?? input.value.length;
            const nextValue = `${input.value.slice(0, start)}${emoji}${input.value.slice(end)}`;
            if (nextValue.length > input.maxLength) return;
            input.setRangeText(emoji, start, end, 'end');
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.focus();
            closePicker();
        });
        document.addEventListener('click', event => {
            if (!picker.classList.contains('hidden')
                && !picker.contains(event.target)
                && event.target !== toggle) {
                closePicker();
            }
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !picker.classList.contains('hidden')) {
                closePicker(true);
            }
        });
        const modal = document.getElementById('chatProfileModal');
        const close = () => {
            modal.classList.add('hidden');
            this.chatProfileRequestId++;
            this.chatProfileTrigger?.focus();
            this.chatProfileTrigger = null;
        };
        document.getElementById('closeChatProfile')?.addEventListener('click', close);
        modal?.addEventListener('click', event => {
            if (event.target === modal) close();
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !modal.classList.contains('hidden')) close();
        });
    },

    async openChatProfile(userId, fallbackName, trigger) {
        const modal = document.getElementById('chatProfileModal');
        const title = document.getElementById('chatProfileTitle');
        const bio = document.getElementById('chatProfileBio');
        const requestId = ++this.chatProfileRequestId;
        this.chatProfileTrigger = trigger;
        title.textContent = fallbackName;
        bio.textContent = this.text('profileLoading');
        modal.classList.remove('hidden');
        document.getElementById('closeChatProfile').focus();
        try {
            const profile = await PortalBackend.loadChatProfile(userId);
            if (requestId !== this.chatProfileRequestId || modal.classList.contains('hidden')) return;
            title.textContent = profile.displayName || fallbackName;
            bio.textContent = profile.bioVisible
                ? (profile.bio || this.text('emptyChatProfileBio'))
                : this.text('privateChatProfile');
        } catch (error) {
            if (requestId !== this.chatProfileRequestId || modal.classList.contains('hidden')) return;
            bio.textContent = this.text('chatProfileLoadFailed');
            this.showBackendError(error.message);
            console.error('Learner profile loading failed:', error);
        }
    },

    authErrorMessage(error) {
        const code = error?.code || error?.message || '';
        if (/email_confirmation_required/i.test(code)) return this.text('disableEmailConfirmation');
        if (/rate.?limit|too many requests/i.test(code)) return this.text('authRateLimit');
        if (/invalid login credentials/i.test(code)) return this.text('invalidCredentials');
        if (/already registered|user already exists/i.test(code)) return this.text('accountExists');
        if (/password should be at least|password.*characters/i.test(code)) return this.text('passwordTooShort');
        return error?.message || this.text('unexpectedError');
    },

    onBackendStatus(configured) {
        document.getElementById('authSetupNotice').classList.toggle('hidden', configured);
        document.getElementById('chatConnection').textContent =
            this.text(configured ? 'signInToChat' : 'setupRequired');
        document.querySelector('.chat-note').textContent =
            this.text(configured ? 'signInToChatNote' : 'communitySetupNote');
        document.getElementById('videoLocalNotice').textContent = this.text('videoLocalNotice');
        this.showFormMessage(
            document.getElementById('authMessage'),
            configured ? '' : this.text('backendSetupNeeded'),
            configured ? '' : 'error'
        );
        const canManage = configured && PortalBackend.isAdmin();
        document.getElementById('showVideoForm').classList.toggle('hidden', !canManage);
        document.getElementById('showExamForm').classList.toggle('hidden', !canManage);
        document.getElementById('showFileForm').classList.toggle('hidden', !canManage);
        document.getElementById('showAnnouncementForm').classList.toggle('hidden', !canManage);
        document.getElementById('videoAdminForm').classList.add('hidden');
        if (!configured) this.showWelcomeIfNeeded();
    },

    onSessionChanged(user, profile, isAdmin) {
        const profileName = profile?.display_name?.trim();
        const metadataName = user?.user_metadata?.display_name?.trim();
        const name = (profileName && profileName !== 'Learner' ? profileName : null)
            || metadataName
            || profileName
            || user?.email?.split('@')[0]
            || this.text('guest');
        document.getElementById('profileDisplayName').textContent = name;
        document.getElementById('profileEmail').textContent = user?.email || this.text('notSignedIn');
        document.getElementById('sidebarUserName').textContent = name;
        this.setAvatarImages(profile?.avatar_url || '', name);
        const bioDisplay = document.getElementById('profileBioDisplay');
        bioDisplay.textContent = profile?.bio || '';
        bioDisplay.classList.toggle('hidden', !profile?.bio);
        document.getElementById('sidebarAccountState').textContent = this.text(
            user ? 'cloudSynced' : (PortalBackend.configured ? 'signInToSync' : 'localProgress')
        );
        document.querySelector('#syncStatus > span:last-child').textContent = this.text(
            user ? 'cloudSyncOn' : (PortalBackend.configured ? 'signInToSync' : 'deviceOnly')
        );
        document.getElementById('authForm').classList.toggle('hidden', Boolean(user));
        document.getElementById('profileEditForm').classList.toggle('hidden', !user);
        document.getElementById('authModeToggle').classList.toggle('hidden', Boolean(user));
        document.getElementById('signOutButton').classList.toggle('hidden', !user);
        document.getElementById('authHeading').textContent =
            user ? this.text('accountSettings') : this.text(this.authMode === 'signup' ? 'createAccount' : 'signIn');
        document.getElementById('authSetupNotice').classList.toggle('hidden', PortalBackend.configured);
        if (user) {
            document.getElementById('profileEditName').value = name;
            document.getElementById('profileEditEmail').value = user.email || '';
            document.getElementById('profileBio').value = profile?.bio || '';
            document.getElementById('profileVisibilityToggle').checked = profile?.is_public !== false;
            document.getElementById('profileVisibilityToggle').disabled = false;
        } else {
            document.getElementById('profileVisibilityToggle').checked = true;
            document.getElementById('profileVisibilityToggle').disabled = true;
        }
        document.getElementById('chatInput').disabled = !user;
        document.querySelector('#chatForm button[type="submit"]').disabled = !user;
        document.getElementById('chatEmojiToggle').disabled = !user;
        document.getElementById('chatConnection').textContent = this.text(user ? 'connected' : 'signInToChat');
        document.querySelector('.chat-note').textContent = this.text(
            user ? 'communityRespect' : (PortalBackend.configured ? 'signInToChatNote' : 'communitySetupNote')
        );
        document.getElementById('showExamForm').classList.toggle('hidden', !isAdmin);
        document.getElementById('showFileForm').classList.toggle('hidden', !isAdmin);
        document.getElementById('showVideoForm').classList.toggle('hidden', !isAdmin);
        document.getElementById('showAnnouncementForm').classList.toggle('hidden', !isAdmin);
        document.getElementById('ownerLearnerGrades').classList.toggle('hidden', !isAdmin);
        this.renderOwnerLearners();
        document.getElementById('videoLocalNotice').classList.toggle('hidden', PortalBackend.configured);
        if (PortalBackend.configured && !user) {
            this.videos = [];
            this.exams = [];
            this.renderVideos();
            this.renderExams();
        }
        if (!isAdmin) {
            document.getElementById('videoAdminForm').classList.add('hidden');
            document.getElementById('examAdminForm').classList.add('hidden');
            document.getElementById('fileAdminForm').classList.add('hidden');
        }
        updateLanguageUI(this.storage.get('language', 'ar'));
        if (user) {
            if (this.lastTutorialUserId !== user.id && !this.storage.get('tutorialCompleted', false)) {
                this.startTutorial();
            }
            this.lastTutorialUserId = user.id;
            localStorage.setItem('lumaWelcomeSeen', 'true');
        } else {
            if (this.tutorialActive) {
                document.getElementById('tutorialModal').classList.add('hidden');
                this.tutorialActive = false;
            }
            this.lastTutorialUserId = null;
            this.showWelcomeIfNeeded();
        }
        this.lastSessionUserId = user?.id || null;
    },

    showBackendError(message) {
        const authMessage = document.getElementById('authMessage');
        const chatNote = document.querySelector('.chat-note');
        if (authMessage) this.showFormMessage(authMessage, message, 'error');
        if (chatNote) chatNote.textContent = message;
    },

    refreshAfterSync() {
        this.renderExamResults();
        this.updateDashboard();
        this.syncProfileDisplay();
        const language = this.storage.get('language', 'ar');
        updateLanguageUI(language);
    },

    setSharedVideos(videos) {
        this.videos = videos;
        this.renderVideos();
        this.updateDashboard();
    },

    setSharedExams(exams) {
        this.exams = exams;
        this.renderExams();
        this.updateDashboard();
    },

    setSharedFiles(files) {
        FilesManager.files = files.reduce((grouped, file) => {
            (grouped[file.subject] ||= []).push(file);
            return grouped;
        }, {});
        FilesManager.render();
        StudyHome.render();
    },

    renderChatMessages(messages, forceBottom = false) {
        const container = document.getElementById('chatMessages');
        const isVisible = container.clientHeight > 0;
        const wasAtBottom = isVisible
            && container.scrollHeight - container.scrollTop - container.clientHeight < 48;
        const previousScrollTop = container.scrollTop;
        container.replaceChildren();
        if (!messages.length) {
            const empty = document.createElement('div');
            empty.className = 'empty-state';
            const heading = document.createElement('h3');
            heading.textContent = this.text('communityReadyTitle');
            const description = document.createElement('p');
            description.textContent = this.text('noChatMessages');
            empty.append(heading, description);
            container.appendChild(empty);
        } else {
            messages.forEach(message => {
                const row = document.createElement('article');
                row.className = `chat-message${message.user_id === PortalBackend.user?.id ? ' own-message' : ''}`;
                const profile = Array.isArray(message.profiles) ? message.profiles[0] : message.profiles;
                const authorName = profile?.display_name || this.text('guest');
                const heading = document.createElement('div');
                heading.className = 'chat-message-heading';
                const avatar = document.createElement('span');
                avatar.className = 'chat-avatar';
                avatar.setAttribute('aria-hidden', 'true');
                const avatarInitial = document.createElement('span');
                avatarInitial.textContent = Array.from(authorName.trim())[0]?.toLocaleUpperCase() || 'L';
                avatar.appendChild(avatarInitial);
                if (message.avatar_url) {
                    const image = document.createElement('img');
                    image.src = message.avatar_url;
                    image.alt = '';
                    image.loading = 'lazy';
                    image.onerror = () => image.remove();
                    avatar.appendChild(image);
                }
                const author = document.createElement('button');
                author.type = 'button';
                author.className = 'chat-author';
                author.textContent = authorName;
                author.setAttribute('aria-label', this.text('viewChatProfileFor', { name: authorName }));
                author.addEventListener('click', () => this.openChatProfile(message.user_id, authorName, author));
                const time = document.createElement('time');
                time.dateTime = message.created_at;
                time.textContent = new Intl.DateTimeFormat(
                    this.storage.get('language', 'ar') === 'ar' ? 'ar' : 'en',
                    { hour: 'numeric', minute: '2-digit' }
                ).format(new Date(message.created_at));
                heading.append(avatar, author, time);
                const isOwnMessage = message.user_id === PortalBackend.user?.id;
                if (isOwnMessage && this.chatEditingMessageId !== message.id) {
                    const actions = document.createElement('div');
                    actions.className = 'chat-message-actions';
                    const editButton = document.createElement('button');
                    editButton.type = 'button';
                    editButton.dataset.i18n = 'edit';
                    editButton.textContent = this.text('edit');
                    editButton.addEventListener('click', () => {
                        this.chatEditingMessageId = message.id;
                        this.renderChatMessages(messages);
                        document.querySelector('.chat-edit-form textarea')?.focus();
                    });
                    const deleteButton = document.createElement('button');
                    deleteButton.type = 'button';
                    deleteButton.dataset.i18n = 'delete';
                    deleteButton.textContent = this.text('delete');
                    deleteButton.addEventListener('click', async () => {
                        if (!window.confirm(this.text('confirmDeleteChatMessage'))) return;
                        deleteButton.disabled = true;
                        try {
                            await PortalBackend.deleteChatMessage(message.id);
                        } catch (error) {
                            deleteButton.disabled = false;
                            this.showBackendError(error.message);
                            console.error('Chat message deletion failed:', error);
                        }
                    });
                    actions.append(editButton, deleteButton);
                    heading.appendChild(actions);
                }
                row.appendChild(heading);
                if (isOwnMessage && this.chatEditingMessageId === message.id) {
                    const form = document.createElement('form');
                    form.className = 'chat-edit-form';
                    const textarea = document.createElement('textarea');
                    textarea.maxLength = 1000;
                    textarea.required = true;
                    textarea.placeholder = this.text('editMessagePlaceholder');
                    textarea.dataset.i18nPlaceholder = 'editMessagePlaceholder';
                    textarea.value = message.body;
                    textarea.setAttribute('aria-label', this.text('editMessagePlaceholder'));
                    textarea.dataset.i18nAriaLabel = 'editMessagePlaceholder';
                    const controls = document.createElement('div');
                    controls.className = 'chat-edit-actions';
                    const saveButton = document.createElement('button');
                    saveButton.type = 'submit';
                    saveButton.className = 'btn btn-primary';
                    saveButton.dataset.i18n = 'saveChanges';
                    saveButton.textContent = this.text('saveChanges');
                    const cancelButton = document.createElement('button');
                    cancelButton.type = 'button';
                    cancelButton.className = 'btn btn-secondary';
                    cancelButton.dataset.i18n = 'cancel';
                    cancelButton.textContent = this.text('cancel');
                    cancelButton.addEventListener('click', () => {
                        this.chatEditingMessageId = null;
                        this.renderChatMessages(messages);
                    });
                    controls.append(saveButton, cancelButton);
                    form.append(textarea, controls);
                    form.addEventListener('submit', async event => {
                        event.preventDefault();
                        const body = textarea.value.trim();
                        if (!body) {
                            this.showBackendError(this.text('messageRequired'));
                            textarea.focus();
                            return;
                        }
                        saveButton.disabled = true;
                        this.chatEditingMessageId = null;
                        this.chatSavingMessageId = message.id;
                        try {
                            await PortalBackend.editChatMessage(message.id, body);
                        } catch (error) {
                            this.chatEditingMessageId = message.id;
                            saveButton.disabled = false;
                            this.showBackendError(error.message);
                            console.error('Chat message update failed:', error);
                        } finally {
                            this.chatSavingMessageId = null;
                        }
                    });
                    row.appendChild(form);
                } else {
                    const body = document.createElement('p');
                    body.textContent = message.body;
                    row.appendChild(body);
                }
                container.appendChild(row);
            });
        }
        const shouldScrollToBottom = forceBottom || wasAtBottom || this.chatNeedsInitialScroll;
        if (shouldScrollToBottom && !isVisible) this.chatNeedsInitialScroll = true;
        if (isVisible && shouldScrollToBottom) {
            container.scrollTop = container.scrollHeight;
            this.chatNeedsInitialScroll = false;
        } else if (isVisible) {
            container.scrollTop = previousScrollTop;
        }
        this.renderNotifications(messages);
    },

    setAnnouncements(announcements) {
        const previousIds = new Set(this.announcements.map(item => item.id));
        this.announcements = announcements || [];
        const newAnnouncements = this.hasReceivedAnnouncements
            ? this.announcements.filter(item => !previousIds.has(item.id))
            : [];
        if (newAnnouncements.some(item => item.created_by !== PortalBackend.user?.id)) {
            this.playNotificationSound('announcement');
        }
        if (!this.hasReceivedAnnouncements) {
            const newest = this.announcements[0];
            if (newest) this.showAnnouncementToast(newest);
            this.hasReceivedAnnouncements = true;
        } else {
            newAnnouncements
                .slice(0, 3)
                .forEach(item => this.showAnnouncementToast(item));
        }
        this.renderAnnouncements();
        this.renderNotifications(PortalBackend.chatMessages || []);
    },

    showAnnouncementToast(announcement) {
        const shownIds = new Set(this.storage.get('shownAnnouncementToastIds', []));
        if (shownIds.has(announcement.id)) return;
        shownIds.add(announcement.id);
        this.storage.set('shownAnnouncementToastIds', [...shownIds].slice(-200));

        const region = document.getElementById('announcementToasts');
        const toast = document.createElement('button');
        toast.type = 'button';
        toast.className = 'announcement-toast';
        toast.dataset.announcementId = announcement.id;
        toast.setAttribute('aria-label', announcement.title);
        const title = document.createElement('strong');
        title.textContent = announcement.title;
        const body = document.createElement('span');
        body.textContent = announcement.body;
        toast.append(title, body);
        toast.addEventListener('click', () => {
            this.markNotificationRead(`announcement:${announcement.id}`);
            this.dismissAnnouncementToast(announcement.id);
        });
        region.appendChild(toast);
        this.announcementToastTimers.set(
            announcement.id,
            window.setTimeout(() => this.dismissAnnouncementToast(announcement.id), 8000)
        );
    },

    dismissAnnouncementToast(id) {
        const timer = this.announcementToastTimers.get(id);
        if (timer) window.clearTimeout(timer);
        this.announcementToastTimers.delete(id);
        document.querySelectorAll('.announcement-toast').forEach(toast => {
            if (toast.dataset.announcementId === String(id)) toast.remove();
        });
    },

    renderAnnouncements() {
        StudyHome.renderUpdates();
        const container = document.getElementById('announcementsList');
        if (!container) return;
        container.replaceChildren();
        if (!this.announcements.length) {
            const empty = document.createElement('p');
            empty.className = 'empty-inline';
            empty.textContent = this.text('noAnnouncements');
            container.appendChild(empty);
            return;
        }
        this.announcements.forEach(announcement => {
            const article = document.createElement('article');
            article.className = 'announcement-item';
            article.dataset.announcementId = String(announcement.id);
            const heading = document.createElement('div');
            heading.className = 'announcement-heading';
            const title = document.createElement('h4');
            title.textContent = announcement.title;
            const time = document.createElement('time');
            time.dateTime = announcement.created_at;
            time.textContent = new Intl.DateTimeFormat(
                this.storage.get('language', 'ar') === 'ar' ? 'ar' : 'en',
                { dateStyle: 'medium' }
            ).format(new Date(announcement.created_at));
            heading.append(title, time);
            if (PortalBackend.isAdmin()) {
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'text-button announcement-delete';
                remove.textContent = this.text('delete');
                remove.addEventListener('click', async () => {
                    if (!window.confirm(this.text('confirmDeleteAnnouncement'))) return;
                    try {
                        await PortalBackend.deleteAnnouncement(announcement.id);
                    } catch (error) {
                        this.showBackendError(error.message);
                        console.error('Announcement deletion failed:', error);
                    }
                });
                heading.appendChild(remove);
            }
            const body = document.createElement('p');
            body.textContent = announcement.body;
            article.append(heading, body);
            container.appendChild(article);
        });
    },

    renderNotifications(messages) {
        const container = document.getElementById('dashboardNotifications');
        if (!container) return;
        container.replaceChildren();
        const settings = this.storage.get('settings', {});
        const entries = [];
        if (settings.notificationsEnabled !== false) {
            if (settings.announcementNotifications !== false) {
                this.announcements.slice(0, 10).forEach(item => entries.push({
                    id: `announcement:${item.id}`,
                    title: item.title,
                    body: item.body,
                    createdAt: item.created_at,
                    type: 'announcement'
                }));
            }
            if (settings.chatNotifications !== false) {
                [...messages].slice(-10).forEach(item => {
                    if (item.user_id === PortalBackend.user?.id) return;
                    const profile = Array.isArray(item.profiles) ? item.profiles[0] : item.profiles;
                    entries.push({
                        id: `message:${item.id}`,
                        title: profile?.display_name || this.text('guest'),
                        body: item.body,
                        createdAt: item.created_at,
                        type: 'message'
                    });
                });
            }
        }
        entries.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        this.notificationEntries = entries.slice(0, 15);
        const readIds = new Set(this.storage.get('readNotificationIds', []));
        const unreadCount = this.notificationEntries.filter(entry => !readIds.has(entry.id)).length;
        const badge = document.getElementById('notificationBadge');
        const notificationButton = document.getElementById('notificationToggle');
        badge.textContent = String(unreadCount);
        badge.classList.toggle('hidden', unreadCount === 0);
        notificationButton.setAttribute('aria-label', this.text('notificationsCount', { count: unreadCount }));

        if (!this.notificationEntries.length) {
            container.className = 'empty-inline';
            container.textContent = this.text('noNotifications');
            return;
        }
        container.className = 'notification-list';
        this.notificationEntries.forEach(entry => {
            const row = document.createElement('article');
            row.className = `notification-item${readIds.has(entry.id) ? '' : ' unread'}`;
            const heading = document.createElement('strong');
            heading.textContent = entry.type === 'announcement'
                ? `${this.text('announcements')}: ${entry.title}`
                : `${this.text('community')}: ${entry.title}`;
            const body = document.createElement('p');
            body.textContent = entry.body;
            const time = document.createElement('time');
            time.dateTime = entry.createdAt;
            time.textContent = new Intl.DateTimeFormat(
                this.storage.get('language', 'ar') === 'ar' ? 'ar' : 'en',
                { dateStyle: 'short', timeStyle: 'short' }
            ).format(new Date(entry.createdAt));
            row.append(heading, body, time);
            container.appendChild(row);
        });
    },

    syncProfileDisplay() {
        if (PortalBackend.user) return;
        const savedName = this.storage.get('profileName', '');
        const name = savedName || this.text('guest');
        document.getElementById('sidebarUserName').textContent = name;
        document.getElementById('profileDisplayName').textContent = name;
        document.getElementById('profileEmail').textContent = this.text('notSignedIn');
        this.setAvatarImages('', name);
        if (savedName) document.getElementById('profileName').value = savedName;
    },

    markNotificationsRead() {
        const readIds = new Set(this.storage.get('readNotificationIds', []));
        this.notificationEntries.forEach(entry => readIds.add(entry.id));
        this.storage.set('readNotificationIds', [...readIds].slice(-200));
        this.renderNotifications(PortalBackend.chatMessages || []);
    },

    markNotificationRead(id) {
        const readIds = new Set(this.storage.get('readNotificationIds', []));
        readIds.add(id);
        this.storage.set('readNotificationIds', [...readIds].slice(-200));
        this.renderNotifications(PortalBackend.chatMessages || []);
    },

    escapeHtml(value) {
        const element = document.createElement('span');
        element.textContent = value;
        return element.innerHTML;
    }
};

document.addEventListener('DOMContentLoaded', () => {
    // Initialize storage and managers in correct order
    const storage = new StorageManager('studyDashboard');
    const subjectsManager = new SubjectsManager(storage);
    window.subjectsManager = subjectsManager;

    // --- Subject dropdown population ---
    function updateSubjectDropdowns() {
        const subjects = subjectsManager.subjects;
        // Quiz upload
        const quizSubject = document.getElementById('quizSubject');
        if (quizSubject) {
            quizSubject.innerHTML = '';
            subjects.forEach(s => {
                const opt = document.createElement('option');
                opt.value = s;
                opt.textContent = PortalUI.subjectName(s);
                quizSubject.appendChild(opt);
            });
        }
    }
    updateSubjectDropdowns();
    // Update dropdowns when subjects change
    subjectsManager.onSubjectsChanged = updateSubjectDropdowns;


    // Language selection
    const lang = storage.get('language', 'ar');
    const langSelect = document.getElementById('languageSelect');
    if (langSelect) langSelect.value = lang;

    const quiz = new QuizEngine(storage);
    window.quizEngine = quiz;
    UIController.init(storage);
    FilesManager.init(storage);
    PortalUI.init(storage);
    window.studyTools = new window.StudyToolsManager(storage);
    window.videoNotes = new window.VideoNotes(storage);

    // Now update language UI
    updateLanguageUI(lang);
    updateSubjectDropdowns();
    subjectsManager.renderSubjectsList();
    if (langSelect) {
        langSelect.addEventListener('change', (e) => {
            const selectedLang = e.target.value;
            storage.set('language', selectedLang);
            updateLanguageUI(selectedLang);
            updateSubjectDropdowns();
            subjectsManager.renderSubjectsList();
        });
    }

});
