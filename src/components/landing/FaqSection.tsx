import { useTranslation } from "react-i18next";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

const FaqSection = () => {
  const { t } = useTranslation();

  const faqs = [
    { q: "faq.q1", a: "faq.a1" },
    { q: "faq.q2", a: "faq.a2" },
    { q: "faq.q3", a: "faq.a3" },
    { q: "faq.q4", a: "faq.a4" },
    { q: "faq.q5", a: "faq.a5" },
    { q: "faq.q6", a: "faq.a6" },
    { q: "faq.q7", a: "faq.a7" },
    { q: "faq.q8", a: "faq.a8" },
    { q: "faq.q9", a: "faq.a9" },
    { q: "faq.q10", a: "faq.a10" },
    { q: "faq.q11", a: "faq.a11" },
    { q: "faq.q12", a: "faq.a12" },
  ];

  return (
    <section id="faq" className="py-24 px-6 bg-background">
      <div className="container max-w-3xl mx-auto">
        <div className="text-center mb-16">
          <span className="inline-block px-4 py-1.5 rounded-full bg-primary/10 text-primary font-body font-semibold text-sm mb-4">
            {t("faq.badge")}
          </span>
          <h2 className="text-3xl md:text-4xl font-bold font-display text-foreground mb-4">
            {t("faq.title")}
          </h2>
          <p className="text-muted-foreground text-lg font-body">
            {t("faq.subtitle")}
          </p>
        </div>

        <Accordion type="single" collapsible className="w-full">
          {faqs.map((faq, i) => (
            <AccordionItem key={i} value={`item-${i}`} className="mb-4 border border-border/50 rounded-lg px-4 bg-card shadow-sm data-[state=open]:shadow-md transition-all">
              <AccordionTrigger className="font-display font-semibold text-left hover:no-underline hover:text-primary">
                {t(faq.q)}
              </AccordionTrigger>
              <AccordionContent className="font-body text-muted-foreground leading-relaxed">
                {t(faq.a)}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
};

export default FaqSection;
