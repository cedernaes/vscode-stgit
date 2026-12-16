<!--
The name of VS Code's Keyboard Shortcuts, as in <KeyboardShortcuts>Keyboard Shortcuts</KeyboardShortcuts>. In the StGit
Guide panel, it opens them on the keys of all the extension's commands.
-->
<script setup lang="ts">
import { openKeyboardShortcuts, useInPanel } from "./panel";

const inPanel = useInPanel();
</script>

<template>
    <a v-if="inPanel" href="#" @click.prevent="openKeyboardShortcuts()"><slot /></a>
    <strong v-else><slot /></strong>
</template>
