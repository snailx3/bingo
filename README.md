# Bingo

Générateur de grille de bingo 5x5 à remplir, partager et cocher à plusieurs, en direct.

**En ligne :** [ledoudi.com/bingo](https://ledoudi.com/bingo/)

## Fonctions
- 25 cases à remplir, mélange de la grille, cases verrouillables
- Une case touchée passe en vert, puis en rouge, puis revient à blanc
- Un lien de partage : toutes les personnes qui l'ouvrent cochent la même grille en temps réel
- Sans compte ni installation

## Structure
| Chemin | Contenu |
|---|---|
| `src/page.html` | La page (HTML, CSS et JavaScript) |
| `src/worker.js` | Le serveur : page, image de partage, grilles partagées (Durable Objects, WebSocket) |
| `wrangler.jsonc` | Configuration Cloudflare |

Une grille partagée est effacée après 365 jours sans modification.

## Lancer en local
Créer un fichier `.dev.vars` :
```
CLE="une-cle"
SEL="une-longue-valeur-aleatoire"
```
puis `npx wrangler dev`, et ouvrir http://localhost:8787/bingo/.

## Mise en ligne
Chaque push sur `main` est mis en ligne par Cloudflare (Workers Builds). Secrets à définir sur Cloudflare :

| Secret | Rôle |
|---|---|
| `CLE` | Clé de la grille privée (`/bingo/#<clé>`) |
| `SEL` | Signe le cookie d'accès à la grille privée |
| `MDP_DEFAUT` | Mot de passe par défaut de la grille privée, haché (JSON `sel`, `h`, `v`) |
