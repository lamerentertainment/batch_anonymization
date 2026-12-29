<template>
    <dialog ref="dialog" class="modal" aria-labelledby="word-selection-title" @cancel.prevent="$emit('close')">
        <div class="modal-box max-w-3xl flex flex-col max-h-[85vh]">
            <h3 id="word-selection-title" class="font-bold text-lg">Welche Teile anonymisieren?</h3>
            <div class="flex items-center gap-2 my-3">
                <span class="text-sm text-base-content/60 truncate mr-auto">{{ fileName }}</span>
                <button type="button" class="btn btn-xs" @click="chosen = sections.map((_, i) => i)">Alle</button>
                <button type="button" class="btn btn-xs" @click="chosen = []">Keine</button>
            </div>
            <ul class="border border-base-300 rounded-lg overflow-y-auto flex-1 min-h-0">
                <li v-for="(section, i) in sections" :key="i">
                    <label
                        class="flex items-baseline gap-2 py-1 pr-3 cursor-pointer text-sm hover:bg-base-200"
                        :class="{ 'bg-primary/10': chosen.includes(i) }"
                        :style="{ paddingLeft: 12 + section.level * 16 + 'px' }"
                    >
                        <input type="checkbox" class="checkbox checkbox-xs checkbox-primary self-center shrink-0" :checked="chosen.includes(i)" @change="toggle(i)">
                        <span v-if="section.label" class="text-base-content/60 tabular-nums shrink-0">{{ section.label }}</span>
                        <span class="truncate" :class="{ 'font-semibold': section.isTitle }">{{ section.text }}</span>
                    </label>
                </li>
            </ul>
            <p class="text-xs text-base-content/60 mt-3">
                Mit einem Abschnitt werden seine Unterabschnitte gewählt. Bei einer Auswahl fällt das Inhaltsverzeichnis weg;
                Kopf- und Fusszeilen bleiben, die Nummern der Abschnitte auch.
            </p>
            <p v-if="error" role="alert" class="text-sm text-error mt-2">{{ error }}</p>
            <div class="modal-action mt-3">
                <button type="button" class="btn btn-sm btn-ghost" :disabled="busy" @click="$emit('close')">Abbrechen</button>
                <button type="button" class="btn btn-sm" :disabled="busy" @click="$emit('whole')">Ganzes Dokument</button>
                <button type="button" class="btn btn-sm btn-primary" :disabled="busy || chosen.length === 0" @click="$emit('apply', [...chosen].sort((a, b) => a - b))">
                    <span v-if="busy" class="loading loading-spinner loading-xs"></span>
                    Auswahl übernehmen
                </button>
            </div>
        </div>
    </dialog>
</template>

<script>
import { toggleSection } from '../utils/sectionChoice.js';

export default {
    name: 'WordSelection',
    props: {
        fileName: { type: String, required: true },
        sections: { type: Array, required: true },
        initial: { type: Array, default: () => [] },
        busy: Boolean,
        error: { type: String, default: null }
    },
    emits: ['apply', 'whole', 'close'],
    data() {
        return { chosen: [...this.initial] };
    },
    mounted() {
        this.$refs.dialog.showModal();
    },
    methods: {
        toggle(index) {
            this.chosen = toggleSection(this.sections, this.chosen, index);
        }
    }
};
</script>
