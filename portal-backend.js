window.PortalBackend = {
    client: null,
    storage: null,
    ui: null,
    user: null,
    profile: null,
    announcements: [],
    chatMessages: [],
    chatAvatarCache: new Map(),
    hasReceivedChat: false,
    seenChatMessageIds: new Set(),
    configured: false,
    suppressProgressSync: false,
    progressSyncTimer: null,
    progressReadyFor: null,
    progressUpload: null,
    personalToolKeys: ['flashcardDecks', 'selectedFlashcardDeck', 'videoNotes', 'studyTasks'],
    chatPollTimer: null,
    announcementPollTimer: null,
    sessionUpdateId: 0,

    async loadClientLibrary() {
        if (window.supabase?.createClient) return;
        await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js';
            script.onload = resolve;
            script.onerror = () => reject(new Error('Could not load the account service library.'));
            document.head.appendChild(script);
        });
        if (!window.supabase?.createClient) {
            throw new Error('The account service library did not initialize.');
        }
    },

    async init(ui, storage) {
        this.ui = ui;
        this.storage = storage;
        const config = window.STUDY_APP_CONFIG || {};
        if (!config.supabaseUrl || !config.supabaseAnonKey) {
            this.ui.onBackendStatus(false);
            return;
        }

        try {
            await this.loadClientLibrary();
            this.client = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
            this.configured = true;
            this.ui.onBackendStatus(true);
            this.client.auth.onAuthStateChange((_event, session) => {
                window.setTimeout(() => {
                    this.applySession(session).catch(error => {
                        console.error('Account session update failed:', error);
                        this.ui.showBackendError(error.message);
                    });
                }, 0);
            });
            const { data, error } = await this.client.auth.getSession();
            if (error) throw error;
            await this.applySession(data.session);
        } catch (error) {
            console.error('Cloud service initialization failed:', error);
            this.ui.showBackendError(error.message);
        }
    },

    isAdmin() {
        return Boolean(this.profile?.is_admin);
    },

    async applySession(session) {
        const sessionUpdateId = ++this.sessionUpdateId;
        const nextUser = session?.user || null;
        const userChanged = this.user?.id !== nextUser?.id;
        if (userChanged) {
            window.clearTimeout(this.progressSyncTimer);
            this.progressSyncTimer = null;
            this.chatMessages = [];
            this.chatAvatarCache.clear();
            this.hasReceivedChat = false;
            this.seenChatMessageIds.clear();
            if (this.ui) {
                this.ui.chatEditingMessageId = null;
                this.ui.chatSavingMessageId = null;
                this.ui.chatNeedsInitialScroll = Boolean(nextUser);
            }
        }
        this.user = nextUser;
        this.storage.setUserScope(this.user?.id);
        if (userChanged) {
            this.progressReadyFor = null;
            if (!document.getElementById('tool-progress').hidden) window.studyTools?.renderFocusLeaderboard();
            window.studyTools?.reloadTasks();
            window.studyTools?.reloadDecks(true);
            window.videoNotes?.refresh();
        }
        this.profile = null;
        if (this.user) {
            const [coreProfile, customProfile] = await Promise.all([
                this.client.from('profiles')
                    .select('id,display_name,is_admin')
                    .eq('id', this.user.id)
                    .maybeSingle(),
                this.client.from('user_profiles')
                    .select('bio,avatar_path,is_public')
                    .eq('id', this.user.id)
                    .maybeSingle()
            ]);
            if (sessionUpdateId !== this.sessionUpdateId) return;
            if (coreProfile.error) throw coreProfile.error;
            if (customProfile.error) throw customProfile.error;
            this.profile = { ...coreProfile.data, ...customProfile.data };
            if (this.profile.avatar_path) {
                const { data, error } = await this.client.storage
                    .from('profile-avatars')
                    .createSignedUrl(this.profile.avatar_path, 86400);
                if (error) throw error;
                this.profile.avatar_url = data.signedUrl;
            }
        }
        if (sessionUpdateId !== this.sessionUpdateId) return;
        this.ui.onSessionChanged(this.user, this.profile, this.isAdmin());
        try {
            await this.loadAnnouncements();
        } catch (error) {
            console.error('Announcement loading failed:', error);
            this.ui.showBackendError(error.message);
        }
        if (sessionUpdateId !== this.sessionUpdateId) return;
        if (!this.user) {
            window.clearInterval(this.chatPollTimer);
            this.chatPollTimer = null;
            this.chatMessages = [];
            this.ui.setOwnerExamResults([]);
            this.ui.renderChatMessages([]);
            this.ui.renderNotifications([]);
            this.ui.setSharedFiles([]);
            return;
        }
        try {
            await Promise.all([
                this.loadProgress(),
                this.loadContent(),
                this.loadChat({ forceBottom: userChanged })
            ]);
            await this.loadExamResults();
            if (this.isAdmin()) await this.loadOwnerExamResults();
            else this.ui.setOwnerExamResults([]);
            if (sessionUpdateId !== this.sessionUpdateId) return;
            this.startChatPolling();
        } catch (error) {
            console.error('Cloud data loading failed:', error);
            this.ui.showBackendError(error.message);
        }
    },

    async signUp(name, email, password) {
        const { data, error } = await this.client.auth.signUp({
            email,
            password,
            options: { data: { display_name: name } }
        });
        if (error) throw error;
        if (!data.session) {
            const confirmationError = new Error('Email confirmation must be disabled for immediate sign-in.');
            confirmationError.code = 'email_confirmation_required';
            throw confirmationError;
        }
        return data;
    },

    async signIn(email, password) {
        const { data, error } = await this.client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        return data;
    },

    async signOut() {
        const { error } = await this.client.auth.signOut();
        if (error) throw error;
    },

    async updateProfile({ name, bio, password, avatarFile }) {
        if (avatarFile && !['image/jpeg', 'image/png', 'image/webp'].includes(avatarFile.type)) {
            throw new Error('Choose a JPG, PNG, or WebP profile picture.');
        }
        if (avatarFile && avatarFile.size > 2 * 1024 * 1024) {
            throw new Error('Profile pictures must be 2 MB or smaller.');
        }
        const updates = { data: { display_name: name } };
        if (password) updates.password = password;
        const { error: authError } = await this.client.auth.updateUser(updates);
        if (authError) throw authError;
        const { error: profileError } = await this.client
            .from('profiles')
            .update({ display_name: name })
            .eq('id', this.user.id);
        if (profileError) throw profileError;
        const customUpdates = {
            bio,
            is_public: this.profile?.is_public !== false,
            updated_at: new Date().toISOString()
        };
        let nextAvatarPath = null;
        if (avatarFile) {
            const safeExtension = avatarFile.type === 'image/png' ? 'png'
                : avatarFile.type === 'image/webp' ? 'webp' : 'jpg';
            nextAvatarPath = `${this.user.id}/${Date.now()}.${safeExtension}`;
            const { error: uploadError } = await this.client.storage
                .from('profile-avatars')
                .upload(nextAvatarPath, avatarFile, { contentType: avatarFile.type, upsert: false });
            if (uploadError) throw uploadError;
            customUpdates.avatar_path = nextAvatarPath;
        }
        const { error: customProfileError } = await this.client
            .from('user_profiles')
            .update(customUpdates)
            .eq('id', this.user.id);
        if (customProfileError) {
            if (nextAvatarPath) {
                const { error: cleanupError } = await this.client.storage
                    .from('profile-avatars')
                    .remove([nextAvatarPath]);
                if (cleanupError) console.error('New profile picture cleanup failed:', cleanupError);
            }
            throw customProfileError;
        }
        const oldAvatarPath = this.profile?.avatar_path;
        if (nextAvatarPath && oldAvatarPath) {
            const { error: removeError } = await this.client.storage
                .from('profile-avatars')
                .remove([oldAvatarPath]);
            if (removeError) {
                throw new Error(`Profile updated, but the previous picture could not be removed: ${removeError.message}`);
            }
        }
        await this.applySession((await this.client.auth.getSession()).data.session);
    },

    async updateProfileVisibility(isPublic) {
        if (!this.user) throw new Error('Sign in to change profile privacy.');
        const { error } = await this.client.from('user_profiles')
            .update({ is_public: Boolean(isPublic), updated_at: new Date().toISOString() })
            .eq('id', this.user.id);
        if (error) throw error;
        if (this.profile) this.profile.is_public = Boolean(isPublic);
    },

    async loadAnnouncements() {
        const { data, error } = await this.client
            .from('announcements')
            .select('id,title,body,created_at,created_by')
            .order('created_at', { ascending: false })
            .limit(20);
        if (error) throw error;
        this.announcements = data || [];
        this.ui.setAnnouncements(this.announcements);
        this.startAnnouncementPolling();
    },

    startAnnouncementPolling() {
        if (this.announcementPollTimer) return;
        this.announcementPollTimer = window.setInterval(() => {
            this.loadAnnouncements().catch(error => {
                window.clearInterval(this.announcementPollTimer);
                this.announcementPollTimer = null;
                console.error('Announcement refresh failed:', error);
                this.ui.showBackendError(error.message);
            });
        }, 30000);
    },

    async publishAnnouncement({ title, body }) {
        if (!this.isAdmin()) throw new Error('Only the platform owner can publish announcements.');
        const { data, error } = await this.client.from('announcements')
            .insert({ title, body, created_by: this.user.id })
            .select('id,title,body,created_at,created_by')
            .single();
        if (error) throw error;
        this.announcements = [data, ...this.announcements];
        this.ui.setAnnouncements(this.announcements);
        return data;
    },

    async deleteAnnouncement(id) {
        if (!this.isAdmin()) throw new Error('Only the platform owner can delete announcements.');
        const { error } = await this.client.from('announcements').delete().eq('id', id);
        if (error) throw error;
        this.announcements = this.announcements.filter(item => item.id !== id);
        this.ui.setAnnouncements(this.announcements);
    },

    async saveExamResult(result) {
        if (!this.user) return null;
        const examId = typeof result.examId === 'string'
            && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result.examId)
            ? result.examId
            : null;
        if (result.essays?.length) {
            const { data, error } = await this.client.rpc('submit_written_exam', {
                p_exam_id: examId, p_attempt_id: result.attemptId, p_answers: result.answers
            });
            if (error) throw error;
            return data;
        }
        const { data, error } = await this.client.from('exam_results').insert({
            attempt_id: result.attemptId,
            user_id: this.user.id,
            exam_id: examId,
            student_name: result.studentName || this.profile?.display_name || this.user.email || 'Learner',
            quiz_title: result.quizTitle,
            score: result.score,
            correct_count: result.correctCount,
            total_questions: result.totalQuestions,
            created_at: result.date
        }).select('id').single();
        if (error) throw error;
        return data;
    },

    async gradeExamEssay(resultId, index, correct) {
        const { error } = await this.client.rpc('grade_exam_essay', {
            p_result_id: resultId, p_question_index: index, p_correct: correct
        });
        if (error) throw error;
    },

    async loadExamResults({ refreshLanguage = true } = {}) {
        if (!this.user) return;
        const userId = this.user.id;
        const { data, error } = await this.client.from('exam_results')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: true });
        if (error) throw error;
        if (this.user?.id !== userId) return;

        const results = this.storage.get('quizResults', []);
        const resultIndexes = new Map(results.map((result, index) => [result.attemptId, index]));
        data.forEach(row => {
            const result = {
                attemptId: row.attempt_id || row.id,
                studentName: row.student_name,
                quizTitle: row.quiz_title,
                score: row.score,
                correctCount: row.correct_count,
                totalQuestions: row.total_questions,
                date: row.created_at,
                pending: (row.essay_answers || []).length > Object.keys(row.essay_grades || {}).length
            };
            const index = resultIndexes.get(result.attemptId);
            if (index === undefined) {
                resultIndexes.set(result.attemptId, results.length);
                results.push(result);
            } else {
                results[index] = result;
            }
        });
        this.storage.set('quizResults', results);
        if (refreshLanguage) this.ui.refreshAfterSync();
        else {
            this.ui.renderExamResults();
            this.ui.updateDashboard();
        }
    },

    async loadOwnerExamResults() {
        if (!this.isAdmin()) {
            this.ui.setOwnerExamResults([]);
            return;
        }
        const ownerId = this.user.id;
        const pageSize = 500;
        const results = [];
        for (let from = 0; ; from += pageSize) {
            const { data, error } = await this.client.from('exam_results')
                .select('*')
                .order('created_at', { ascending: false })
                .range(from, from + pageSize - 1);
            if (error) throw error;
            results.push(...(data || []));
            if (!data || data.length < pageSize) break;
        }
        const profiles = [];
        for (let from = 0; ; from += pageSize) {
            const { data, error } = await this.client.from('profiles')
                .select('id,display_name')
                .order('display_name', { ascending: true })
                .range(from, from + pageSize - 1);
            if (error) throw error;
            profiles.push(...(data || []));
            if (!data || data.length < pageSize) break;
        }
        if (this.user?.id !== ownerId || !this.isAdmin()) return;
        const names = new Map(profiles.map(profile => [profile.id, profile.display_name]));
        this.ui.setOwnerExamResults(results.map(result => ({
            ...result,
            display_name: names.get(result.user_id) || result.student_name
        })), profiles);
    },

    async loadExamLeaderboard(examId) {
        if (!this.user) throw new Error('Sign in to view exam leaderboards.');
        const { data, error } = await this.client.rpc('get_exam_leaderboard', {
            p_exam_id: examId
        });
        if (error) throw error;
        return data || [];
    },

    async loadProgress() {
        const userId = this.user.id;
        const sessionUpdateId = this.sessionUpdateId;
        this.progressReadyFor = null;
        // Finish an older write before taking the snapshot that will restore this session.
        if (this.progressUpload) await this.progressUpload.catch(() => {});
        if (sessionUpdateId !== this.sessionUpdateId) return;
        const { data, error } = await this.client
            .from('user_progress')
            .select('data')
            .eq('user_id', userId)
            .maybeSingle();
        if (sessionUpdateId !== this.sessionUpdateId) return;
        if (error) {
            this.ui.showBackendError(error.message);
            return;
        }

        const excludedKeys = new Set(['videos', 'exams', 'files', 'profileName']);
        const remoteData = Object.fromEntries(
            Object.entries(data?.data || {}).filter(([key]) => !excludedKeys.has(key))
        );
        let hasLocalEdits = false;
        for (const key of this.personalToolKeys) {
            const saved = this.storage.get(key);
            // Keep edits saved just before refresh and upgrade older device-only data.
            if (saved !== null && (localStorage.getItem(this.pendingToolKey(key)) || !(key in remoteData))) {
                remoteData[key] = saved;
                hasLocalEdits = true;
            }
        }
        this.suppressProgressSync = true;
        try {
            this.storage.replaceAll(remoteData);
        } finally {
            this.suppressProgressSync = false;
        }
        this.progressReadyFor = userId;
        window.studyTools?.reloadTasks(false);
        window.studyTools?.reloadDecks();
        window.videoNotes?.refresh();
        this.ui.refreshAfterSync();
        if (hasLocalEdits) this.scheduleProgressSync();
    },

    pendingToolKey(key) {
        // Keep sync bookkeeping outside the account's exported progress data.
        return 'pending:' + this.storage.getStorageKey(key);
    },

    scheduleProgressSync(changedKey) {
        if (!this.configured || !this.user || this.suppressProgressSync) return;
        if (this.personalToolKeys.includes(changedKey)) {
            localStorage.setItem(this.pendingToolKey(changedKey), '1');
        }
        if (this.progressReadyFor !== this.user.id) return;
        window.clearTimeout(this.progressSyncTimer);
        this.progressSyncTimer = window.setTimeout(() => {
            this.syncProgress().catch(error => {
                console.error('Progress sync failed:', error);
                this.ui.showBackendError(error.message);
            });
        }, 700);
    },

    async syncProgress() {
        const userId = this.user?.id;
        if (!userId || this.progressReadyFor !== userId) return;
        if (this.progressUpload) {
            this.scheduleProgressSync();
            return;
        }
        const excludedKeys = new Set(['videos', 'exams', 'files', 'profileName']);
        const data = Object.fromEntries(
            this.storage.getAllKeys()
                .filter(key => !excludedKeys.has(key))
                .map(key => [key, this.storage.get(key)])
        );
        this.progressUpload = this.saveProgress(data);
        try {
            await this.progressUpload;
            if (this.user?.id !== userId) return;
            for (const key of this.personalToolKeys) {
                if (JSON.stringify(this.storage.get(key)) === JSON.stringify(data[key])) {
                    localStorage.removeItem(this.pendingToolKey(key));
                }
            }
        } finally {
            this.progressUpload = null;
        }
    },

    async saveProgress(data) {
        if (!this.user) return;
        const { error } = await this.client.from('user_progress').upsert({
            user_id: this.user.id,
            data,
            updated_at: new Date().toISOString()
        });
        if (error) throw error;
    },

    async loadContent() {
        const [videos, exams, files] = await Promise.all([
            this.client.from('videos').select('id,title,youtube_id,subject,created_at').order('created_at', { ascending: false }),
            this.client.from('exams').select('id,title,description,subject,due_at,questions,created_at').order('created_at', { ascending: false }),
            this.client.from('study_files').select('id,title,description,subject,object_path,mime_type,created_at').order('created_at', { ascending: false })
        ]);

        for (const result of [videos, exams, files]) {
            if (result.error) {
                this.ui.showBackendError(result.error.message);
                return;
            }
        }

        this.ui.setSharedVideos(videos.data.map(row => ({
            id: row.id,
            title: row.title,
            videoId: row.youtube_id,
            subject: row.subject,
            addedAt: row.created_at
        })));
        this.ui.setSharedExams(exams.data.map(row => ({
            id: row.id,
            title: row.title,
            description: row.description,
            subject: row.subject,
            dueDate: row.due_at,
            questions: row.questions
        })));

        const signedFiles = await Promise.all(files.data.map(async file => {
            const downloadName = this.fileDownloadName(file.title, file.object_path, file.mime_type);
            const { data, error } = await this.client.storage
                .from('study-resources')
                .createSignedUrl(file.object_path, 3600);
            if (error) throw error;
            const { data: downloadData, error: downloadError } = await this.client.storage
                .from('study-resources')
                .createSignedUrl(file.object_path, 3600, { download: downloadName });
            if (downloadError) throw downloadError;
            return {
                id: file.id,
                name: file.title,
                description: file.description,
                subject: file.subject,
                url: data.signedUrl,
                downloadUrl: downloadData.signedUrl,
                downloadName,
                type: file.mime_type,
                addedAt: file.created_at,
                objectPath: file.object_path
            };
        }));
        this.ui.setSharedFiles(signedFiles);
    },

    fileDownloadName(title, objectPath, mimeType) {
        const mimeExtensions = {
            'application/pdf': 'pdf',
            'text/plain': 'txt',
            'text/markdown': 'md',
            'image/png': 'png',
            'image/jpeg': 'jpg',
            'image/gif': 'gif'
        };
        const storedExtension = objectPath.split('/').pop()?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
        const extension = mimeExtensions[mimeType] || storedExtension;
        const safeTitle = title.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'download';
        const baseTitle = safeTitle.replace(/\.(pdf|txt|md|png|jpe?g|gif)$/i, '');
        return extension ? `${baseTitle}.${extension}` : safeTitle;
    },

    async publishVideo(video) {
        if (!this.isAdmin()) throw new Error('Only the platform owner can manage shared content.');
        const { data, error } = await this.client.from('videos').insert({
            title: video.title,
            youtube_id: video.videoId,
            subject: video.subject,
            created_by: this.user.id
        }).select('id,title,youtube_id,subject,created_at').single();
        if (error) throw error;
        return {
            id: data.id,
            title: data.title,
            videoId: data.youtube_id,
            subject: data.subject,
            addedAt: data.created_at
        };
    },

    async updateVideo(id, video) {
        if (!this.isAdmin()) throw new Error('Only the platform owner can manage shared content.');
        const { data, error } = await this.client.from('videos').update({
            title: video.title,
            youtube_id: video.videoId,
            subject: video.subject
        }).eq('id', id).select('id,title,youtube_id,subject,created_at').single();
        if (error) throw error;
        return {
            id: data.id,
            title: data.title,
            videoId: data.youtube_id,
            subject: data.subject,
            addedAt: data.created_at
        };
    },

    async deleteVideo(id) {
        if (!this.isAdmin()) throw new Error('Only the platform owner can manage shared content.');
        const { error } = await this.client.from('videos').delete().eq('id', id).select('id').single();
        if (error) throw error;
    },

    async publishExam(exam) {
        if (!this.isAdmin()) throw new Error('Only the platform owner can manage shared content.');
        const { data, error } = await this.client.from('exams').insert({
            title: exam.title,
            description: exam.description || '',
            subject: exam.subject || 'Arabic',
            due_at: exam.dueDate || null,
            questions: exam.questions,
            created_by: this.user.id
        }).select('id,title,description,subject,due_at,questions').single();
        if (error) throw error;
        return {
            id: data.id,
            title: data.title,
            description: data.description,
            subject: data.subject,
            dueDate: data.due_at,
            questions: data.questions
        };
    },

    async updateExam(id, exam) {
        if (!this.isAdmin()) throw new Error('Only the platform owner can manage shared content.');
        const { data, error } = await this.client.from('exams').update({
            title: exam.title,
            description: exam.description || '',
            subject: exam.subject || 'Arabic',
            due_at: exam.dueDate || null,
            questions: exam.questions
        }).eq('id', id).select('id,title,description,subject,due_at,questions').single();
        if (error) throw error;
        return {
            id: data.id,
            title: data.title,
            description: data.description,
            subject: data.subject,
            dueDate: data.due_at,
            questions: data.questions
        };
    },

    async deleteExam(id) {
        if (!this.isAdmin()) throw new Error('Only the platform owner can manage shared content.');
        const { error } = await this.client.from('exams').delete().eq('id', id).select('id').single();
        if (error) throw error;
    },

    async uploadFile(file, subject, title, description = '') {
        if (!this.isAdmin()) throw new Error('Only the platform owner can manage shared content.');
        const safeName = file.name.replace(/[^\w.-]+/g, '_');
        const objectPath = `${subject}/${Date.now()}-${safeName}`;
        const { error: uploadError } = await this.client.storage
            .from('study-resources')
            .upload(objectPath, file, { contentType: file.type, upsert: false });
        if (uploadError) throw uploadError;

        const { error: metadataError } = await this.client.from('study_files').insert({
            title,
            description,
            subject,
            object_path: objectPath,
            mime_type: file.type,
            created_by: this.user.id
        });
        if (metadataError) {
            const { error: cleanupError } = await this.client.storage
                .from('study-resources')
                .remove([objectPath]);
            if (cleanupError) console.error('Uploaded file cleanup failed:', cleanupError);
            throw metadataError;
        }
        await this.loadContent();
    },

    async updateFile(id, { file, subject, title, description = '' }) {
        if (!this.isAdmin()) throw new Error('Only the platform owner can manage shared content.');
        let newObjectPath = null;
        let oldObjectPath = null;
        const updates = { title, subject, description };
        if (file) {
            const { data: currentFile, error: currentFileError } = await this.client
                .from('study_files')
                .select('object_path')
                .eq('id', id)
                .single();
            if (currentFileError) throw currentFileError;
            oldObjectPath = currentFile.object_path;
            const safeName = file.name.replace(/[^\w.-]+/g, '_');
            newObjectPath = `${subject}/${Date.now()}-${safeName}`;
            const { error: uploadError } = await this.client.storage
                .from('study-resources')
                .upload(newObjectPath, file, { contentType: file.type, upsert: false });
            if (uploadError) throw uploadError;
            updates.object_path = newObjectPath;
            updates.mime_type = file.type;
        }

        const { error } = await this.client.from('study_files')
            .update(updates)
            .eq('id', id)
            .select('object_path')
            .single();
        if (error) {
            if (newObjectPath) {
                const { error: cleanupError } = await this.client.storage
                    .from('study-resources')
                    .remove([newObjectPath]);
                if (cleanupError) console.error('Replacement file cleanup failed:', cleanupError);
            }
            throw error;
        }
        if (oldObjectPath) {
            const { error: cleanupError } = await this.client.storage
                .from('study-resources')
                .remove([oldObjectPath]);
            if (cleanupError) {
                await this.loadContent();
                throw new Error(`File details were updated, but the replaced file could not be removed: ${cleanupError.message}`);
            }
        }
        await this.loadContent();
    },

    async deleteFile(id) {
        if (!this.isAdmin()) throw new Error('Only the platform owner can manage shared content.');
        const { data, error } = await this.client.from('study_files')
            .delete()
            .eq('id', id)
            .select('object_path')
            .single();
        if (error) throw error;
        const { error: storageError } = await this.client.storage
            .from('study-resources')
            .remove([data.object_path]);
        await this.loadContent();
        if (storageError) {
            throw new Error(`File entry was deleted, but the stored file could not be removed: ${storageError.message}`);
        }
    },

    async loadChat({ forceBottom = false } = {}) {
        if (!this.user) return;
        const { data, error } = await this.client
            .from('chat_messages')
            .select('id,user_id,body,created_at,profiles(display_name)')
            .order('created_at', { ascending: false })
            .limit(100);
        if (error) {
            this.ui.showBackendError(error.message);
            return;
        }
        const messages = data.reverse();
        const hasNewIncomingMessage = this.hasReceivedChat && messages.some(message =>
            !this.seenChatMessageIds.has(message.id) && message.user_id !== this.user.id
        );
        messages.forEach(message => this.seenChatMessageIds.add(message.id));
        if (this.seenChatMessageIds.size > 500) {
            this.seenChatMessageIds = new Set([...this.seenChatMessageIds].slice(-250));
        }
        this.hasReceivedChat = true;
        try {
            this.chatMessages = await this.addChatAvatars(messages);
        } catch (avatarError) {
            console.error('Chat avatar loading failed:', avatarError);
            this.ui.showBackendError(avatarError.message);
            this.chatMessages = messages.map(message => ({ ...message, avatar_url: null }));
        }
        if (hasNewIncomingMessage) this.ui.playNotificationSound('chat');
        this.ui.renderChatMessages(this.chatMessages, forceBottom);
    },

    async addChatAvatars(messages) {
        const userIds = [...new Set(messages.map(message => message.user_id))];
        if (!userIds.length) return messages;
        const { data: avatarProfiles, error: profileError } = await this.client
            .rpc('get_chat_avatar_paths', { p_user_ids: userIds });
        if (profileError) throw profileError;
        const avatarPathByUserId = new Map(
            (avatarProfiles || []).map(profile => [profile.user_id, profile.avatar_path])
        );
        const avatarPaths = [...new Set(avatarPathByUserId.values())];
        const now = Date.now();
        const pathsToSign = avatarPaths.filter(path => {
            const cached = this.chatAvatarCache.get(path);
            return !cached || cached.expiresAt <= now + 60000;
        });
        if (pathsToSign.length) {
            const { data, error } = await this.client.storage
                .from('profile-avatars')
                .createSignedUrls(pathsToSign, 3600);
            if (error) throw error;
            for (const signedUrl of data || []) {
                if (!signedUrl.signedUrl) {
                    throw new Error(signedUrl.error?.message || 'A chat profile picture could not be loaded.');
                }
                this.chatAvatarCache.set(signedUrl.path, {
                    url: signedUrl.signedUrl,
                    expiresAt: Date.now() + 55 * 60 * 1000
                });
            }
            if (pathsToSign.some(path => !this.chatAvatarCache.has(path))) {
                throw new Error('A chat profile picture could not be loaded.');
            }
        }
        return messages.map(message => {
            const avatarPath = avatarPathByUserId.get(message.user_id);
            return {
                ...message,
                avatar_url: avatarPath ? this.chatAvatarCache.get(avatarPath)?.url || null : null
            };
        });
    },

    startChatPolling() {
        window.clearInterval(this.chatPollTimer);
        this.chatPollTimer = window.setInterval(() => {
            if (this.ui.chatEditingMessageId || this.ui.chatSavingMessageId) return;
            this.loadChat().catch(error => {
                console.error('Chat refresh failed:', error);
                this.ui.showBackendError(error.message);
            });
        }, 5000);
    },

    async sendChat(body) {
        const { error } = await this.client.from('chat_messages').insert({
            user_id: this.user.id,
            body
        });
        if (error) throw error;
        await this.loadChat({ forceBottom: true });
    },

    async editChatMessage(messageId, body) {
        if (!this.user) throw new Error('Sign in to edit your messages.');
        const normalizedBody = body.trim();
        if (!normalizedBody || normalizedBody.length > 1000) {
            throw new Error('Messages must be between 1 and 1000 characters.');
        }
        const { data, error } = await this.client.from('chat_messages')
            .update({ body: normalizedBody })
            .eq('id', messageId)
            .eq('user_id', this.user.id)
            .select('id')
            .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('The message could not be edited. It may have been deleted.');
        await this.loadChat();
    },

    async deleteChatMessage(messageId) {
        if (!this.user) throw new Error('Sign in to delete your messages.');
        const { data, error } = await this.client.from('chat_messages')
            .delete()
            .eq('id', messageId)
            .eq('user_id', this.user.id)
            .select('id')
            .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('The message could not be deleted. It may have already been removed.');
        await this.loadChat();
    },

    async loadChatProfile(userId) {
        if (!this.user) throw new Error('Sign in to view learner profiles.');
        const [profileResult, detailsResult] = await Promise.all([
            this.client.from('profiles')
                .select('display_name')
                .eq('id', userId)
                .maybeSingle(),
            this.client.from('user_profiles')
                .select('bio')
                .eq('id', userId)
                .maybeSingle()
        ]);
        if (profileResult.error) throw profileResult.error;
        if (detailsResult.error) throw detailsResult.error;
        if (!profileResult.data) throw new Error('This learner profile is unavailable.');
        return {
            displayName: profileResult.data.display_name,
            bio: detailsResult.data?.bio || '',
            bioVisible: Boolean(detailsResult.data)
        };
    }
};
