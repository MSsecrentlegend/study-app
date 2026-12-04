window.VideoNotes = class VideoNotes {
    constructor(storage) {
        this.storage = storage;
        this.video = null;
        this.duration = 0;
        this.scope = storage.getStoragePrefix();
        this.editingId = null;
        this.form = document.getElementById('videoNoteForm');
        this.textInput = document.getElementById('videoNoteText');
        this.timeInput = document.getElementById('videoNoteTimestamp');
        this.feedback = document.getElementById('videoNoteFeedback');
        this.form.addEventListener('submit', async event => {
            event.preventDefault();
            const submit = this.form.querySelector('[type="submit"]');
            if (submit.disabled) return;
            submit.disabled = true;
            try {
                await this.save();
            } finally {
                submit.disabled = false;
            }
        });
        document.getElementById('videoNoteCurrentTime').addEventListener('click', () => {
            const seconds = PortalUI.getVideoTimestamp();
            if (seconds == null) {
                this.message('noteTimeUnavailable', 'error');
                return;
            }
            this.timeInput.value = this.formatTime(seconds);
            this.message();
        });
        this.cancelButton = document.getElementById('cancelVideoNoteEdit');
        this.cancelButton.addEventListener('click', () => this.resetForm());
        this.refresh();
    }

    showVideo(video) {
        if (this.video?.videoId !== video?.videoId) this.resetForm();
        this.video = video;
        this.refresh();
    }

    getNotes() {
        const notes = this.storage.get('videoNotes', []);
        return Array.isArray(notes) ? notes : [];
    }

    parseTime(value) {
        if (!value) return null;
        if (!/^(?:\d{1,3}:)?\d{1,3}:[0-5]\d$/.test(value)) return NaN;
        const parts = value.split(':').map(Number);
        if (parts.length === 3 && parts[1] > 59) return NaN;
        return parts.reduce((seconds, part) => seconds * 60 + part, 0);
    }

    formatTime(seconds) {
        const minutes = Math.floor(seconds / 60);
        const remainder = String(seconds % 60).padStart(2, '0');
        if (minutes < 60) return minutes + ':' + remainder;
        return Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0') + ':' + remainder;
    }

    message(key, type) {
        PortalUI.showFormMessage(this.feedback, key ? PortalUI.text(key) : '', type);
    }

    resetForm() {
        this.editingId = null;
        this.form.reset();
        this.cancelButton.hidden = true;
        document.getElementById('removeNoteImageRow').hidden = true;
        this.message();
    }

    async save() {
        if (!this.video) return;
        const text = this.textInput.value.trim();
        const seconds = this.parseTime(this.timeInput.value.trim());
        if (Number.isNaN(seconds)) {
            this.message('noteInvalidTime', 'error');
            this.timeInput.focus();
            return;
        }
        const video = this.video;
        const scope = this.scope;
        const editingId = this.editingId;
        const file = document.getElementById('videoNoteImage').files[0];
        const removeImage = document.getElementById('removeNoteImage').checked;
        let uploadedImage;
        try {
            uploadedImage = await StudyImages.read(file);
        } catch (error) {
            this.message('imageAttachmentError', 'error');
            return;
        }
        if (this.video !== video || this.scope !== scope || this.editingId !== editingId) return;
        const notes = this.getNotes();
        const existing = notes.find(note => note.id === editingId);
        const image = uploadedImage || (removeImage ? null : existing?.image);
        if (!text && !image) {
            this.textInput.focus();
            return;
        }
        const note = {
            id: this.editingId || window.studyTools.makeId(),
            video: { id: this.video.id, videoId: this.video.videoId, title: this.video.title, subject: this.video.subject },
            text,
            image,
            seconds
        };
        const next = [note, ...notes.filter(item => item.id !== note.id)];
        if (!this.storage.set('videoNotes', next)) {
            this.message('noteSaveFailed', 'error');
            return;
        }
        this.resetForm();
        this.message('noteSaved', 'success');
        this.refresh();
    }

    refresh() {
        const scope = this.storage.getStoragePrefix();
        if (this.scope !== scope) {
            this.scope = scope;
            this.resetForm();
        }

        const notes = this.getNotes();
        const current = document.getElementById('currentVideoNotes');
        current.replaceChildren();
        const currentNotes = notes.filter(note => note.video.videoId === this.video?.videoId);
        this.renderRows(current, currentNotes, true);
        this.renderTimeline(currentNotes);

        const library = document.getElementById('videoNotesLibrary');
        library.replaceChildren();
        const groups = new Map();
        for (const note of notes) {
            if (!groups.has(note.video.videoId)) groups.set(note.video.videoId, []);
            groups.get(note.video.videoId).push(note);
        }
        for (const group of groups.values()) {
            const video = group[0].video;
            const section = document.createElement('section');
            section.className = 'video-note-group';
            const heading = document.createElement('h4');
            heading.textContent = video.title;
            section.appendChild(heading);
            if (video.subject) {
                const subject = document.createElement('p');
                subject.className = 'form-hint';
                subject.textContent = PortalUI.subjectName(video.subject);
                section.appendChild(subject);
            }
            this.renderRows(section, group, false);
            library.appendChild(section);
        }
        if (!groups.size) this.renderRows(library, [], false);
    }

    setDuration(seconds) {
        if (!Number.isFinite(seconds) || seconds < 0 || this.duration === seconds) return;
        this.duration = seconds;
        const notes = this.getNotes().filter(note => note.video.videoId === this.video?.videoId);
        this.renderTimeline(notes);
    }

    renderTimeline(notes) {
        const timeline = document.getElementById('videoNoteTimeline');
        const markers = document.getElementById('videoNoteMarkers');
        const labels = document.getElementById('videoNoteLabels');
        const timedNotes = notes.filter(note => Number.isFinite(note.seconds) && note.seconds >= 0)
            .sort((a, b) => a.seconds - b.seconds);

        timeline.classList.toggle('hidden', !timedNotes.length);
        markers.replaceChildren();
        labels.replaceChildren();
        const laneEnds = [];

        for (const note of timedNotes) {
            const time = this.formatTime(note.seconds);
            const firstLine = note.text.split('\n')[0].trim() || PortalUI.text('noteImage');
            const shortLabel = firstLine.length > 48 ? firstLine.slice(0, 47) + '…' : firstLine;
            const jump = () => PortalUI.openVideo(this.video, note.seconds);
            const label = this.button(time + ' · ' + shortLabel, jump);
            label.dir = 'auto';
            label.title = time + ' · ' + firstLine;

            if (!this.duration || note.seconds > this.duration) {
                labels.appendChild(label);
                continue;
            }

            const position = note.seconds / this.duration;
            const marker = this.button('', jump);
            marker.className = 'video-note-marker';
            marker.tabIndex = -1;
            marker.setAttribute('aria-hidden', 'true');
            marker.title = label.title;
            marker.style.left = (position * 100) + '%';

            // Stagger nearby labels while keeping each one aligned with its timestamp.
            const center = Math.min(.78, Math.max(.22, position));
            let lane = laneEnds.findIndex(previous => center - previous >= .44);
            if (lane < 0) lane = laneEnds.length;
            laneEnds[lane] = center;
            label.classList.add('video-note-label');
            label.style.setProperty('--note-position', (position * 100) + '%');
            label.style.setProperty('--note-lane', String(lane));
            const stem = document.createElement('span');
            stem.className = 'video-note-stem';
            stem.style.left = (position * 100) + '%';
            stem.style.setProperty('--note-lane', String(lane));
            markers.append(stem, marker, label);
        }

        markers.classList.toggle('hidden', !laneEnds.length);
        markers.style.setProperty('--note-lanes', String(laneEnds.length));
    }

    renderRows(container, notes, inPlayer) {
        if (!notes.length) {
            const empty = document.createElement('p');
            empty.className = 'empty-inline';
            empty.textContent = PortalUI.text('noVideoNotes');
            container.appendChild(empty);
            return;
        }
        const ordered = [...notes].sort((a, b) => (a.seconds ?? Infinity) - (b.seconds ?? Infinity));
        for (const note of ordered) {
            const row = document.createElement('article');
            row.className = 'video-note-row';
            const text = document.createElement('p');
            text.dir = 'auto';
            text.textContent = note.text;
            const actions = document.createElement('div');
            actions.className = 'video-note-actions';
            if (note.seconds !== null || !inPlayer) {
                const label = note.seconds === null ? PortalUI.text('openNoteVideo') : this.formatTime(note.seconds);
                const jump = this.button(label, () => {
                    const currentVideo = PortalUI.videos.find(video => video.videoId === note.video.videoId);
                    PortalUI.openVideo(currentVideo || note.video, note.seconds ?? undefined);
                });
                if (note.seconds !== null) {
                    jump.dir = 'ltr';
                    jump.title = PortalUI.text('jumpToNoteTime');
                }
                actions.appendChild(jump);
            }
            if (inPlayer) {
                actions.appendChild(this.button(PortalUI.text('edit'), () => {
                    this.editingId = note.id;
                    this.textInput.value = note.text;
                    this.timeInput.value = note.seconds === null ? '' : this.formatTime(note.seconds);
                    document.getElementById('videoNoteImage').value = '';
                    document.getElementById('removeNoteImage').checked = false;
                    document.getElementById('removeNoteImageRow').hidden = !note.image;
                    this.cancelButton.hidden = false;
                    this.message();
                    this.textInput.focus();
                }));
                actions.appendChild(this.button(PortalUI.text('delete'), () => {
                    if (!window.confirm(PortalUI.text('deleteVideoNoteConfirm'))) return;
                    const next = this.getNotes().filter(item => item.id !== note.id);
                    if (!this.storage.set('videoNotes', next)) {
                        this.message('noteSaveFailed', 'error');
                        return;
                    }
                    if (this.editingId === note.id) this.resetForm();
                    this.refresh();
                }));
            }
            actions.appendChild(this.button(PortalUI.text('turnNoteIntoFlashcard'),
                () => window.studyTools.prepareNoteFlashcard(note)));
            actions.appendChild(this.button(PortalUI.text('planResource'), () => {
                if (inPlayer) document.getElementById('closeVideoModal').click();
                const excerpt = note.text.trim().replace(/\s+/g, ' ').slice(0, 70) || note.video.title;
                window.studyTools.planResource({ kind: 'note', id: note.id, title: PortalUI.text('studyNoteTask', { title: excerpt }) });
            }));
            row.appendChild(text);
            StudyImages.render(row, note.image, PortalUI.text('noteImage'));
            row.appendChild(actions);
            container.appendChild(row);
        }
    }

    button(label, action) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-secondary';
        button.textContent = label;
        button.addEventListener('click', action);
        return button;
    }
};
