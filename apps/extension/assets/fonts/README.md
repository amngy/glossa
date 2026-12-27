# Commissioner

The typeface of Glossa's pages and overlay, by Kostas Bartsokas, under the SIL Open Font License 1.1 (`OFL.txt`).
`commissioner.woff2` is made from the variable font in [google/fonts](https://github.com/google/fonts/tree/main/ofl/commissioner):

```bash
fonttools varLib.instancer Commissioner.ttf FLAR=100 VOLM=60 slnt=0 wght=400:700 -o fixed.ttf
pyftsubset fixed.ttf --layout-features='*' --flavor=woff2 --output-file=commissioner.woff2 \
  --unicodes="U+0000-024F,U+0259,U+02BB-02DD,U+0300-036F,U+0370-03FF,U+0400-052F,U+1E00-1EFF,U+2000-206F,U+2070-209F,U+20A0-20BF,U+2116,U+2122,U+2190-2193,U+2212,U+FB01,U+FB02"
```

It covers Latin, Vietnamese, Cyrillic and modern Greek. Other scripts, and accented Ancient Greek, use the system's fonts.

# Literata

The typeface of the Papyrus subtitle style, by TypeTogether, under the SIL Open Font License 1.1 (`OFL-Literata.txt`).
`literata.woff2` is made from the Medium weight in the npm package `@expo-google-fonts/literata`, with the same
characters as above:

```bash
pyftsubset Literata_500Medium.ttf --layout-features=kern,liga,ccmp,mark,mkmk,locl,calt --flavor=woff2 \
  --output-file=literata.woff2 --unicodes="…"
```
