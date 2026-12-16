<!--
The default keys of a command, as in <Key command="stgit.refresh">r</Key>. In the StGit Guide panel, they open the
command in Keyboard Shortcuts, which shows the user's own key. The text inside is for where the Markdown is read as it
is, as on GitHub; a unit test checks that it is what the component shows.
-->
<script setup lang="ts">
import { computed } from "vue";
import { formatKey } from "../../../src/keybindings";
import { data as defaults } from "./keys.data";
import { openKeyboardShortcuts, useInPanel } from "./panel";

const props = defineProps<{ command: string }>();
const keys = computed(() => defaults[props.command] ?? []);
const inPanel = useInPanel();
</script>

<template>
    <a v-if="inPanel" href="#" class="command-keys" title="Show your key in Keyboard Shortcuts" @click.prevent="openKeyboardShortcuts(command)">
        <template v-for="(key, index) in keys" :key="key">
            <template v-if="index"> or </template>
            <kbd>{{ formatKey(key) }}</kbd>
        </template>
    </a>
    <span v-else class="command-keys">
        <template v-for="(key, index) in keys" :key="key">
            <template v-if="index"> or </template>
            <kbd>{{ formatKey(key) }}</kbd>
        </template>
    </span>
</template>
