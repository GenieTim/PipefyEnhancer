import {
  createFilesystemLoader,
  createEnvironment,
  createFunction,
  createFilter,
} from "twing";
import path from "path";
import fs from "fs";
import y18n from "y18n";
import htmlToPdf from "../utils/html-to-pdf.js";

const __dirname = new URL(".", import.meta.url).pathname;

class Renderer {
  async renderDocumentation(automations, pipe, mailTemplates, flags) {
    let lang = flags.locale;
    let targetFile = flags.filename + "_" + pipe.id + "." + flags.format;

    const translate = y18n({
      locale: lang,
      updateFiles: true,
      directory: path.join(__dirname, "/locales"),
    }).__;

    let loader = createFilesystemLoader(fs);
    loader.addPath(path.join(__dirname, "/templates/"));
    let twing = createEnvironment(loader, {
      cache: false, // path.join(__dirname, '/templates_cache'),
    });
    let translationFunction = createFunction(
      "y18n",
      (_context, text, ...values) =>
        Promise.resolve(translate(text, ...values)),
      [{ name: "text" }],
      { is_variadic: true }
    );
    twing.addFunction(translationFunction);
    twing.addFilter(
      createFilter("replaceHandlebars", function (_context, text) {
        let fieldsReplaced = text.replaceAll(
          /\{\{[ a-z.0-9]*field(\d*)[ ]*\}\}/gi,
          '<a href="#field-$1" class="handlebar-replacement">' +
            translate("Field") +
            " #$1</a>"
        );
        fieldsReplaced = text.replaceAll(
          /\{\{[ ]*card.url[ ]*\}\}/g,
          translate(
            '<span  class="handlebar-replacement">' +
              translate("URL to Card in Pipefy") +
              "</span>"
          )
        );
        fieldsReplaced = text.replaceAll(
          /\{\{[ ]*sender.email[ ]*\}\}/g,
          translate(
            '<span  class="handlebar-replacement">' +
              translate("E-Mail of Sender") +
              "</span>"
          )
        );
        fieldsReplaced = text.replaceAll(
          /\{\{[ ]*sender.name[ ]*\}\}/g,
          translate(
            '<span  class="handlebar-replacement">' +
              translate("Name of Sender") +
              "</span>"
          )
        );
        fieldsReplaced = text.replaceAll(
          /\{\{[ ]*assignees.name[ ]*\}\}/g,
          translate(
            '<span  class="handlebar-replacement">' +
              translate("Name of Assignees") +
              "</span>"
          )
        );
        fieldsReplaced = text.replaceAll(
          /\{\{[ ]*assignees.email[ ]*\}\}/g,
          translate(
            '<span  class="handlebar-replacement">' +
              translate("E-Mail of Assignees") +
              "</span>"
          )
        );
        return Promise.resolve(fieldsReplaced);
      }, [])
    );
    twing.addFilter(
      createFilter("replacePercentagebars", function (_context, text) {
        let fieldsReplaced = text.replaceAll(
          /%\{(?:[0-9.]*)*\.(\d*)[ ]*\}/gi,
          '<a href="#field-$1" class="handlebar-replacement">' +
            translate("Field") +
            " #$1</a>"
        );
        return Promise.resolve(fieldsReplaced);
      }, [])
    );

    let output = await twing.render("index.html.twig", {
      automations: automations,
      pipe: pipe,
      mails: mailTemplates,
    });
    switch (flags.format) {
      case "pdf":
        await htmlToPdf(output, targetFile);
        break;
      case "html":
      default:
        fs.writeFileSync(targetFile, output, { encoding: "utf-8" });
    }
    return targetFile;
  }
}

// module.exports = new Renderer()
export default new Renderer();
