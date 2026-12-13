<!--
The keys of a command, as in <Key command="stgit.refresh">r</Key>. The text inside is for where the Markdown is read
as it is, as on GitHub; a unit test checks that it is what the component shows.
-->
<script setup lang="ts">
import { computed } from "vue";
import { formatKey } from "../../../src/keybindings";
import { data as defaults } from "./keys.data";

const props = defineProps<{ command: string }>();
const keys = computed(() => defaults[props.command] ?? []);
</script>

<template>
    <span v-if="keys.length" class="command-keys">
        <template v-for="(key, index) in keys" :key="key">
            <template v-if="index"> or </template>
            <kbd>{{ formatKey(key) }}</kbd>
        </template>
    </span>
    <em v-else class="command-keys">no key</em>
</template>
