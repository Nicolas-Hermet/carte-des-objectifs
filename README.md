# Carte des objectifs

Un mind map simple pour répondre à « par quoi commencer ? » : des objectifs, les tâches qui y mènent, et les dépendances entre eux, circulaires comprises.

**En ligne : https://nicolas-hermet.github.io/carte-des-objectifs/**

- Objectifs, tâches et sous-tâches en branches, au clavier ou à la souris
- Dépendances entre tâches et objectifs ; les boucles relient sans bloquer
- Choix « OU » : un objectif passe par une option ou une autre ; on peut retenir l'une et mettre les autres de côté
- Glisser un élément sur un autre trace une flèche, dont on change ensuite le type (sous-tâche, dépendance, circulaire) et la couleur
- « Faisable maintenant » met en avant ce que rien ne bloque
- Éléments et liens déplaçables, couleurs et légende modifiables
- Partage par lien, à plusieurs, sans compte

## Raccourcis

| Touche | Action |
|---|---|
| `Tab` | Sous-tâche |
| `Entrée` | Tâche suivante |
| `Espace` ou double-clic | Renommer |
| `Suppr` | Supprimer |
| `Alt` + `↑` `↓` | Réordonner |
| `Ctrl` + `Z` / `Maj` + `Z` | Annuler / rétablir |

## Comment marche le partage

Site statique, sans serveur dédié. Une carte reste dans le `localStorage` du navigateur tant qu'on ne la partage pas.

Au partage, elle est compressée, chiffrée en AES-GCM dans le navigateur, puis publiée sur plusieurs relais [Nostr](https://github.com/nostr-protocol/nips/blob/master/78.md) publics (événement remplaçable, kind 30078). Le secret est dans le fragment du lien (`#m=…`), que le navigateur n'envoie pas au serveur. Chaque élément porte un horodatage : à la fusion, la version la plus récente gagne.

Limites à connaître :

- Qui a le lien peut lire et modifier. On ne peut pas révoquer un lien : repartir d'une nouvelle carte via « Sauvegarder dans un fichier » puis « Ouvrir un fichier ».
- Les relais voient l'adresse IP des visiteurs, la taille et l'heure des mises à jour, pas le contenu.
- Les relais sont gratuits et sans garantie de conservation. Chaque appareil garde sa copie et la republie au besoin.
- Une carte partagée est limitée à environ 60 ko chiffrés.

La liste des relais est en haut de `sync.js`.

## Développement

Aucune étape de build.

```sh
npm start   # http://localhost:8000
npm test    # fusion et chiffrement (Node 20+)
```

`index.html` contient l'interface, `sync.js` le stockage et la synchronisation. `vendor/secp256k1.js` est [noble-secp256k1](https://github.com/paulmillr/noble-secp256k1) 3.3.0 (licence MIT).
